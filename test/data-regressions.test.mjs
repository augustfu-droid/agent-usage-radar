import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createToolAccumulator, streamJsonl, readJsonBounded, LIMITS } from '../src/adapters/_base.mjs';
import { reconcileToolHistory, LEDGER_PARSER_VERSION } from '../src/ledger/history-ledger.mjs';
import { withSafeSqlite, boundedRows } from '../src/utils/sqlite-safe.mjs';
import { discoverWslHomes } from '../src/utils/wsl-discovery.mjs';
import { scanCodex } from '../src/adapters/codex.mjs';
import { scanWorkBuddy } from '../src/adapters/workbuddy.mjs';
import { scanClineFamily } from '../src/adapters/cline-family.mjs';
import { scanHermes } from '../src/adapters/hermes.mjs';
import { scanDreamina } from '../src/adapters/dreamina.mjs';

function fixture(fn) {
  return async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-data-synthetic-'));
    try { await fn(root); } finally {
      assert.ok(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep));
      fs.rmSync(root, { recursive: true, force: true });
    }
  };
}
// The optional native WSL projection check uses Python only on Windows/Linux hosts.
const pythonCandidates = { win32: ['python', 'python3'], linux: ['python3', 'python'] }[process.platform] ?? [];
let localPython = null;
for (const candidate of pythonCandidates) {
  try { execFileSync(candidate, ['-c', 'import sqlite3'], { timeout: 3000, stdio: 'ignore', windowsHide: true }); localPython = candidate; break; } catch {}
}
const skipPythonFixture = !localPython && (pythonCandidates.length
  ? 'Local Python sqlite3 unavailable'
  : 'Native WSL fixture runs on Windows and Linux hosts');
const envFor = root => ({ envId: 'host', homeDir: root, isWsl: false, appData: '', localAppData: '', configRoots: [] });
function record(usages, envId = 'host') {
  const acc = createToolAccumulator({ toolId: 'synthetic', toolName: 'Synthetic', category: 'cli', envId });
  for (const u of usages) acc.addUsage({ model: 'gpt-5.4', day: '2026-11-30', ...u });
  return acc.finalize();
}

test('identity ledger handles repeat, full/partial rotation, corrections, disappearance and environment isolation', fixture(root => {
  const options = { dbPath: path.join(root, 'history.sqlite'), envIds: ['host'] };
  const A = { sourceId: 'synthetic-A', sessions: 1, uncachedInput: 100, output: 10 };
  const B = { sourceId: 'synthetic-B', sessions: 1, uncachedInput: 40, output: 20 };
  const scan = usages => reconcileToolHistory([record(usages)], options);
  assert.equal(scan([A]).records[0].totalTokens, 110);
  assert.equal(scan([A]).records[0].totalTokens, 110);
  assert.equal(scan([B]).records[0].totalTokens, 170);
  assert.equal(scan([A, B]).records[0].totalTokens, 170);
  assert.equal(scan([{ ...B, uncachedInput: 30, output: 5 }]).records[0].totalTokens, 145);
  assert.equal(reconcileToolHistory([], options).records[0].totalTokens, 145);
  const isolated = reconcileToolHistory([record([{ sourceId: 'synthetic-A', output: 7 }], 'wsl:test')], { ...options, envIds: ['wsl:test'] });
  assert.equal(isolated.records[0].totalTokens, 7);
  assert.equal(reconcileToolHistory([], { ...options, persist: false }).records[0].totalTokens, 145);
}));

test('legacy balances are retained as evidence and excluded; unidentified snapshots cannot invent rotation', fixture(root => {
  const dbPath = path.join(root, 'history.sqlite'); const db = new DatabaseSync(dbPath);
  db.exec("CREATE TABLE ledger_v2(env_id TEXT,last_uncached_input_tokens REAL,base_uncached_input_tokens REAL); INSERT INTO ledger_v2 VALUES('host',100,900)"); db.close();
  const r = reconcileToolHistory([record([{ uncachedInput: 40 }])], { dbPath, envIds: ['host'] });
  assert.equal(r.records[0].totalTokens, 40);
  assert.equal(r.coverage.legacyUnverifiedRows, 1);
  assert.equal(r.coverage.legacyLastObservedTokens, 100);
  assert.equal(r.coverage.legacyBalancesIncluded, false);
  assert.equal(r.coverage.status, 'partial');
  const check = new DatabaseSync(dbPath, { readOnly: true });
  assert.equal(check.prepare('SELECT base_uncached_input_tokens AS n FROM ledger_v2').get().n, 900); check.close();
}));

test('identity source replaces model/day allocations and preserves direct zero versus unknown cost', fixture(root => {
  const dbPath = path.join(root, 'history.sqlite');
  const source = { sourceId: 'request-1', calls: 1, uncachedInput: 20, cacheRead: 30, cacheWrite: 50, output: 5, usdCost: 0 };
  let r = reconcileToolHistory([record([source])], { dbPath }).records[0];
  assert.equal(r.totalTokens, 105); assert.equal(r.models[0].directCostCount, 1); assert.equal(r.models[0].estUncachedInputTokens, 0);
  assert.equal(r.days[0].models[0].directCostCount, 1);
  r = reconcileToolHistory([record([{ ...source, model: 'gpt-5.4-mini', day: '2026-11-29', usdCost: null }])], { dbPath }).records[0];
  assert.equal(r.models.length, 1); assert.equal(r.days.length, 1); assert.equal(r.days[0].day, '2026-11-29');
  assert.equal(r.models[0].unknownCostCount, 1); assert.equal(r.models[0].estCacheWriteTokens, 50);
}));

test('SQLite reads a consistent committed WAL snapshot during a live writer without copying', fixture(root => {
  const dbPath = path.join(root, 'live.sqlite'); const writer = new DatabaseSync(dbPath);
  try {
    writer.exec('PRAGMA journal_mode=WAL; CREATE TABLE usage(n INTEGER); INSERT INTO usage VALUES(1); BEGIN IMMEDIATE; INSERT INTO usage VALUES(2)');
    const copy = fs.copyFileSync; fs.copyFileSync = () => { throw new Error('Raw copy forbidden'); };
    try { assert.equal(withSafeSqlite(dbPath, db => db.prepare('SELECT SUM(n) AS n FROM usage').get().n), 1); }
    finally { fs.copyFileSync = copy; }
    writer.exec('COMMIT');
    assert.equal(withSafeSqlite(dbPath, db => db.prepare('SELECT SUM(n) AS n FROM usage').get().n), 3);
    const warnings = [];
    assert.equal(withSafeSqlite(dbPath, db => [...boundedRows(db.prepare('SELECT n FROM usage'), { limit: 1, onWarning: c => warnings.push(c) })]).length, 1);
    assert.deepEqual(warnings, ['sqlite-row-limit']);
  } finally { writer.close(); }
}));

test('bounded readers count malformed/oversized lines and continue valid telemetry', fixture(async root => {
  const log = path.join(root, 'synthetic.jsonl'); const objects = [], warnings = [];
  fs.writeFileSync(log, '{broken\n' + 'x'.repeat(300) + '\n' + JSON.stringify({ tokens: 7 }) + '\n');
  const result = await streamJsonl(log, o => objects.push(o), { maxLineBytes: 100, onWarning: (code, count) => warnings.push([code, count]) });
  assert.equal(objects[0].tokens, 7); assert.equal(result.malformedLines, 1); assert.equal(result.oversizedLines, 1); assert.equal(result.complete, false);
  assert.deepEqual(warnings, [['jsonl-malformed', 1], ['jsonl-line-limit', 1]]);
  assert.equal(readJsonBounded(log, { maxBytes: 10, onWarning: code => warnings.push(code) }), null);
  assert.equal(warnings.at(-1), 'json-size-limit');
}));

function writeRollout(root, id = 'synthetic-session') {
  const dir = path.join(root, '.codex', 'sessions'); fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'synthetic.jsonl');
  const events = [{ type: 'session_meta', payload: { id } }, { type: 'turn_context', payload: { model: 'gpt-5.4' } }, { timestamp: '2026-11-30T00:00:00Z', type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 100, cached_input_tokens: 30, output_tokens: 20, total_tokens: 120 } } } }];
  fs.writeFileSync(file, events.map(e => JSON.stringify(e)).join('\n') + '\n'); return file;
}

test('Codex corrupt index does not suppress rollout; pruned aggregate cannot overwrite known details', fixture(async root => {
  const rollout = writeRollout(root); const index = path.join(root, '.codex', 'state_5.sqlite');
  fs.writeFileSync(index, 'synthetic broken database');
  const raw = await scanCodex(envFor(root)); assert.equal(raw.totalTokens, 120); assert.ok(raw.sourceWarnings.includes('codex-index-unreadable'));
  const options = { dbPath: path.join(root, 'history.sqlite'), envIds: ['host'] };
  reconcileToolHistory([raw], options);
  fs.unlinkSync(index); fs.unlinkSync(rollout);
  const db = new DatabaseSync(index); db.exec("CREATE TABLE threads(id TEXT,tokens_used INTEGER,model TEXT); INSERT INTO threads VALUES('synthetic-session',120,'gpt-5.4')"); db.close();
  const restored = reconcileToolHistory([await scanCodex(envFor(root))], options).records[0];
  assert.equal(restored.totalTokens, 120); assert.equal(restored.cacheReadTokens, 30); assert.equal(restored.unsplitTokens, 0);
}));

test('incomplete source read cannot replace complete persisted telemetry', fixture(root => {
  const dbPath = path.join(root, 'history.sqlite');
  reconcileToolHistory([record([{ sourceId: 'A', uncachedInput: 100 }])], { dbPath });
  const acc = createToolAccumulator({ toolId: 'synthetic', toolName: 'Synthetic', category: 'cli' });
  acc.addUsage({ sourceId: 'A', model: 'gpt-5.4', uncachedInput: 40 }); acc.markSourceIncomplete('A');
  assert.equal(reconcileToolHistory([acc.finalize()], { dbPath }).records[0].totalTokens, 100);
}));

test('WorkBuddy unknown credit schema remains activity only; Dreamina null is not zero', fixture(root => {
  fs.mkdirSync(path.join(root, '.workbuddy')); let db = new DatabaseSync(path.join(root, '.workbuddy', 'workbuddy.db'));
  db.exec("CREATE TABLE sessions(id TEXT,model TEXT,created_at TEXT,updated_at TEXT); CREATE TABLE session_usage(credit_json TEXT); INSERT INTO sessions VALUES('synthetic','gpt-5.4','2026-11-30','2026-11-30'); INSERT INTO session_usage VALUES('{\"balance\":1000,\"used\":3}')"); db.close();
  const wb = scanWorkBuddy(envFor(root)); assert.equal(wb.precision, 'activity_only'); assert.equal(wb.creditsUsed, 0); assert.equal(wb.sessionsCount, 1);
  fs.mkdirSync(path.join(root, '.dreamina_cli')); db = new DatabaseSync(path.join(root, '.dreamina_cli', 'tasks.db'));
  db.exec("CREATE TABLE aigc_task(submit_id TEXT,gen_task_type TEXT,gen_status TEXT,commerce_info TEXT,request TEXT,update_time TEXT)");
  const insert = db.prepare('INSERT INTO aigc_task VALUES(?,?,?,?,?,?)');
  for (const [id, credits] of [['missing', null], ['zero', 0], ['known', 12]]) insert.run(id, 'video', 'success', JSON.stringify({ credit_count: credits }), '{}', '2026-11-30');
  db.close();
  const jimeng = scanDreamina(envFor(root)); assert.equal(jimeng.precision, 'logged_credits'); assert.equal(jimeng.creditsUsed, 12); assert.equal(jimeng.unknownCreditCount, 1); assert.equal(jimeng.tasksCount, 3);
}));

test('WSL resolves only default or explicitly selected accounts with anonymous stable IDs', () => {
  const queried = [];
  const options = { listDistros: () => ['SyntheticDistro'], defaultUser: () => 'alice', resolveHome: (d, u) => { queried.push(u); return `/home/${u}`; }, exists: () => true };
  const first = discoverWslHomes(options); assert.deepEqual(queried, ['alice']); assert.equal(first.length, 1); assert.match(first[0].envId, /^wsl:[a-f0-9]{24}$/); assert.doesNotMatch(first[0].envId, /alice|SyntheticDistro/);
  assert.equal(discoverWslHomes(options)[0].envId, first[0].envId);
  queried.length = 0;
  const selected = discoverWslHomes({ ...options, wslUsers: { SyntheticDistro: ['bob'] } }); assert.deepEqual(queried, ['bob']); assert.notEqual(selected[0].envId, first[0].envId);
  const warnings = []; assert.equal(discoverWslHomes({ ...options, defaultUser: () => '', onWarning: c => warnings.push(c) }).length, 0); assert.deepEqual(warnings, ['wsl-default-user-unavailable']);
});


test('Codex merges stable cumulative observations across partial rotation and corrects the same event', fixture(async root => {
  const file = writeRollout(root);
  const header = [{ type: 'session_meta', payload: { id: 'synthetic-session' } }, { type: 'turn_context', payload: { model: 'gpt-5.4' } }];
  const event = (day, input, output) => ({ timestamp: `${day}T00:00:00Z`, type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: input, output_tokens: output, total_tokens: input + output } } } });
  const e1 = event('2026-11-28', 100, 10), e2 = event('2026-11-29', 140, 30), e3 = event('2026-11-30', 180, 50);
  const options = { dbPath: path.join(root, 'history.sqlite'), envIds: ['host'] };
  const scan = async events => { fs.writeFileSync(file, [...header, ...events].map(e => JSON.stringify(e)).join('\n')); return reconcileToolHistory([await scanCodex(envFor(root))], options).records[0]; };
  assert.equal((await scan([e1, e2])).totalTokens, 170);
  let r = await scan([e2, e3]); assert.equal(r.totalTokens, 230); assert.equal(r.days.find(d => d.day === '2026-11-28').uncachedInputTokens, 100);
  r = await scan([event('2026-11-30', 160, 40)]); assert.equal(r.totalTokens, 200); assert.equal(r.sessionsCount, 1);
  assert.equal((await scan([event('2026-11-30', 160, 40)])).totalTokens, 200);
}));


test('Cline malformed first usage cannot overwrite a previously complete task', fixture(root => {
  const config = path.join(root, 'synthetic-config');
  const taskDir = path.join(config, 'saoudrizwan.claude-dev', 'tasks', 'synthetic-task'); fs.mkdirSync(taskDir, { recursive: true });
  const file = path.join(taskDir, 'ui_messages.json');
  const env = { ...envFor(root), configRoots: [config] }, options = { dbPath: path.join(root, 'history.sqlite'), envIds: ['host'] };
  const row = n => ({ say: 'api_req_started', ts: 1795900000000, text: JSON.stringify({ model: 'gpt-5.4', tokensIn: n }) });
  fs.writeFileSync(file, JSON.stringify([row(100)]));
  assert.equal(reconcileToolHistory(scanClineFamily(env), options).records[0].totalTokens, 100);
  fs.writeFileSync(file, JSON.stringify([{ say: 'api_req_started', text: '{broken' }, row(40)]));
  const raw = scanClineFamily(env); assert.equal(raw[0].historyCoverage.incompleteSources, 1);
  assert.equal(reconcileToolHistory(raw, options).records[0].totalTokens, 100);
}));

test('Hermes cumulative session totals cannot fabricate daily consumption from last_activity_at', fixture(root => {
  fs.mkdirSync(path.join(root, '.hermes')); const db = new DatabaseSync(path.join(root, '.hermes', 'state.db'));
  db.exec("CREATE TABLE sessions(id TEXT,model TEXT,started_at TEXT,last_activity_at TEXT,api_call_count INTEGER,input_tokens INTEGER,output_tokens INTEGER,cache_read_tokens INTEGER,cache_write_tokens INTEGER,reasoning_tokens INTEGER,actual_cost_usd REAL,estimated_cost_usd REAL); INSERT INTO sessions VALUES('synthetic','gpt-5.4','2026-10-01','2026-11-30',2,100,20,0,0,0,NULL,NULL)"); db.close();
  const r = scanHermes(envFor(root)); assert.equal(r.totalTokens, 120); assert.deepEqual(r.days, []);
}));


test('accumulator rejects unsafe or fractional counters while accepting fractional credits and USD', () => {
  const r = record([{ uncachedInput: 1.5, cacheRead: Number.MAX_SAFE_INTEGER + 1, output: 7, calls: Infinity, credits: 0.5, usdCost: 0.125 }, { usdCost: Number.MAX_SAFE_INTEGER + 1 }]);
  assert.equal(r.totalTokens, 7); assert.equal(r.callsCount, 0); assert.equal(r.creditsUsed, 0.5); assert.equal(r.directUsdCost, 0.125); assert.ok(r.invalidValueCount >= 4);
  const sum = record([{ output: Number.MAX_SAFE_INTEGER }, { output: 1 }]);
  assert.equal(sum.totalTokens, Number.MAX_SAFE_INTEGER); assert.ok(sum.sourceWarnings.includes('numeric-total-limit'));
});


test('incompatible parser history is isolated by environment and never merged into a fresh source', fixture(root => {
  const dbPath = path.join(root, 'history.sqlite');
  const cumulative = (id, observationId, n, envId = 'host') => {
    const r = record([{ sourceId: id, observationId, output: n }], envId);
    r.historySources[0].mode = 'cumulative';
    r.historySources[0].observations[0].observedAt = observationId === 'old' ? 1795814400000 : 1795900800000;
    return r;
  };
  reconcileToolHistory([cumulative('A', 'old', 100)], { dbPath });
  reconcileToolHistory([cumulative('B', 'old', 200)], { dbPath });
  reconcileToolHistory([cumulative('C', 'old', 300, 'wsl:synthetic')], { dbPath });
  let db = new DatabaseSync(dbPath); db.prepare('UPDATE history_sources_v3 SET parser_version=?').run(LEDGER_PARSER_VERSION - 1); db.close();
  let result = reconcileToolHistory([], { dbPath, envIds: ['host'], persist: false });
  assert.deepEqual(result.records, []); assert.equal(result.coverage.incompatibleParserRows, 2); assert.equal(result.coverage.status, 'partial');
  assert.equal(reconcileToolHistory([], { dbPath, envIds: ['wsl:synthetic'], persist: false }).coverage.incompatibleParserRows, 1);
  result = reconcileToolHistory([cumulative('A', 'new', 40)], { dbPath, envIds: ['host'] });
  assert.equal(result.records[0].totalTokens, 40); assert.equal(result.coverage.incompatibleParserRows, 1);
  db = new DatabaseSync(dbPath, { readOnly: true });
  const updated = db.prepare('SELECT observations FROM history_sources_v3 WHERE env_id=? AND parser_version=?').get('host', LEDGER_PARSER_VERSION);
  assert.equal(JSON.parse(updated.observations).observations.length, 1); db.close();
  const incomplete = cumulative('B', 'new', 20); incomplete.historySources[0].complete = false;
  result = reconcileToolHistory([incomplete], { dbPath, envIds: ['host'] });
  assert.equal(result.coverage.incompatibleParserRows, 1);
  assert.equal(reconcileToolHistory([], { dbPath, envIds: ['host'], persist: false }).records[0].totalTokens, 40);
}));


test('WSL Hermes native projection reads committed WAL data and excludes raw identities and prompt columns', { skip: skipPythonFixture }, fixture(root => {
  const hermes = path.join(root, '.hermes'); fs.mkdirSync(hermes);
  const dbPath = path.join(hermes, 'state.db'), writer = new DatabaseSync(dbPath);
  let projected = '';
  try {
    writer.exec("PRAGMA journal_mode=WAL; CREATE TABLE sessions(id TEXT,model TEXT,api_call_count INTEGER,input_tokens INTEGER,output_tokens INTEGER,cache_read_tokens INTEGER,cache_write_tokens INTEGER,reasoning_tokens INTEGER,actual_cost_usd REAL,prompt TEXT); INSERT INTO sessions VALUES('private-session-identity','private-model@example.com',1,100,20,30,10,0,0,'private prompt text'); CREATE TABLE session_model_usage(session_id TEXT,model TEXT,billing_provider TEXT,api_call_count INTEGER,input_tokens INTEGER,output_tokens INTEGER,cache_read_tokens INTEGER,cache_write_tokens INTEGER,reasoning_tokens INTEGER,actual_cost_usd REAL); INSERT INTO session_model_usage VALUES('private-session-identity','private-model@example.com','private-provider-identity',1,100,20,30,10,0,0); BEGIN IMMEDIATE; INSERT INTO sessions VALUES('uncommitted-private-id','gpt-5.4',1,400,0,0,0,0,NULL,'private uncommitted prompt')");
    const env = { ...envFor(root), isWsl: true, distro: 'synthetic-distro', wslUser: 'synthetic-account', linuxHome: '/home/synthetic-account' };
    const nativeExecutor = (command, args, options) => {
      assert.equal(command, 'wsl.exe'); assert.equal(args[args.indexOf('--user') + 1], 'synthetic-account');
      const request = JSON.parse(options.input); request.home = root; request.dbPath = dbPath;
      projected = execFileSync(localPython, ['-c', args.at(-1)], { ...options, input: JSON.stringify(request) });
      return projected;
    };
    const r = scanHermes(env, { nativeExecutor });
    const host = scanHermes(envFor(root));
    assert.deepEqual(r.historySources.map(s => s.sourceKey), host.historySources.map(s => s.sourceKey));
    assert.deepEqual(r.historySources.map(s => s.observations.map(o => o.observationKey)), host.historySources.map(s => s.observations.map(o => o.observationKey)));
    assert.equal(r.totalTokens, 160); assert.equal(r.sessionsCount, 1); assert.equal(r.sourceType, 'wsl-native-sqlite'); assert.deepEqual(r.sourceWarnings, []); assert.equal(r.directCostCount, 1);
    assert.doesNotMatch(projected, /private-session|private-model|private prompt|private-provider|uncommitted-private|synthetic-account|[A-Z]:\\/);
    const data = JSON.parse(projected); assert.equal(data.tables.sessions.rows[0].model, 'unknown'); assert.match(data.tables.sessions.rows[0].id, /^[a-f0-9]{64}$/); assert.ok(!data.tables.sessions.columns.includes('prompt'));
    writer.exec('COMMIT');
    assert.equal(scanHermes(env, { nativeExecutor }).totalTokens, 560);
  } finally { writer.close(); }
}));

test('missing WSL native runtime reports a fixed capability reason without exposing errors', fixture(root => {
  fs.mkdirSync(path.join(root, '.hermes')); fs.writeFileSync(path.join(root, '.hermes', 'state.db'), 'synthetic placeholder');
  const r = scanHermes({ ...envFor(root), isWsl: true, distro: 'synthetic', linuxHome: '/home/synthetic' }, { nativeExecutor: () => { throw Object.assign(new Error('private runtime path'), { code: 'ENOENT' }); } });
  assert.equal(r.totalTokens, 0); assert.deepEqual(r.sourceWarnings, ['sqlite-native-runtime-unavailable']); assert.equal(r.sourceType, undefined); assert.doesNotMatch(JSON.stringify(r), /private runtime path/);
}));


test('Node-only Hermes projection shares Host identities, isolates old parser keys and rejects incomplete native corrections', fixture(root => {
  const hash = value => crypto.createHash('sha256').update(value, 'utf8').digest('hex');
  const sessionId = 'synthetic-session-甲', model = 'private-model@example.com', provider = 'synthetic-private-provider';
  fs.mkdirSync(path.join(root, '.hermes'));
  const sourceDb = new DatabaseSync(path.join(root, '.hermes', 'state.db'));
  sourceDb.exec('CREATE TABLE sessions(id TEXT,model TEXT,api_call_count INTEGER,input_tokens INTEGER,output_tokens INTEGER,cache_read_tokens INTEGER,cache_write_tokens INTEGER,reasoning_tokens INTEGER,actual_cost_usd REAL); CREATE TABLE session_model_usage(session_id TEXT,model TEXT,billing_provider TEXT,api_call_count INTEGER,input_tokens INTEGER,output_tokens INTEGER,cache_read_tokens INTEGER,cache_write_tokens INTEGER,reasoning_tokens INTEGER,actual_cost_usd REAL)');
  sourceDb.prepare('INSERT INTO sessions VALUES(?,?,?,?,?,?,?,?,?)').run(sessionId,model,1,100,20,30,10,0,0);
  sourceDb.prepare('INSERT INTO session_model_usage VALUES(?,?,?,?,?,?,?,?,?,?)').run(sessionId,model,provider,1,100,20,30,10,0,0); sourceDb.close();
  const projectedRow = { model: 'unknown', model_identity: hash(model), api_call_count: 1, input_tokens: 100, output_tokens: 20, cache_read_tokens: 30, cache_write_tokens: 10, reasoning_tokens: 0, actual_cost_usd: 0 };
  let invalid = false;
  const nativeExecutor = (_command, _args, options) => {
    const request = JSON.parse(options.input); assert.ok(!Object.values(request.queries).some(q => q.columns.includes('prompt')));
    const values = { ...projectedRow, input_tokens: invalid ? null : 100 };
    return JSON.stringify({ tables: {
      sessions: { columns: request.queries.sessions.columns, rows: [{ ...values, id: hash(sessionId) }] },
      session_model_usage: { columns: request.queries.session_model_usage.columns, rows: [{ ...values, session_id: hash(sessionId), billing_provider: hash(provider) }] },
    }, warnings: invalid ? ['invalid-numeric-values'] : [], warningCounts: invalid ? { 'invalid-numeric-values': 1 } : {} });
  };
  const host = scanHermes(envFor(root));
  const env = { ...envFor(root), isWsl: true, distro: 'synthetic', linuxHome: '/home/synthetic' };
  const native = scanHermes(env, { nativeExecutor });
  assert.equal(native.totalTokens, 160); assert.equal(host.totalTokens, 160);
  assert.deepEqual(native.historySources, host.historySources);
  const dbPath = path.join(root, 'history.sqlite'), options = { dbPath, envIds: ['host'] };
  const legacy = createToolAccumulator({ toolId: 'hermes', toolName: 'Hermes', category: 'coding_agent' });
  legacy.addUsage({ sourceId: sessionId, model: 'gpt-5.4', uncachedInput: 1000 });
  reconcileToolHistory([legacy.finalize(), record([{ sourceId: 'other-tool', output: 7 }])], options);
  const ledger = new DatabaseSync(dbPath); ledger.exec("UPDATE history_sources_v3 SET parser_version=4 WHERE tool_id='hermes'"); ledger.close();
  let result = reconcileToolHistory([host], options);
  assert.equal(result.records.find(r => r.toolId === 'hermes').totalTokens, 160); assert.equal(result.records.find(r => r.toolId === 'synthetic').totalTokens, 7); assert.equal(result.coverage.incompatibleParserRows, 1);
  result = reconcileToolHistory([native], options);
  assert.equal(result.records.find(r => r.toolId === 'hermes').totalTokens, 160);
  assert.equal(reconcileToolHistory([], { ...options, persist: false }).records.find(r => r.toolId === 'hermes').sourceType, 'wsl-native-sqlite');
  invalid = true; const incomplete = scanHermes(env, { nativeExecutor });
  assert.equal(incomplete.invalidValueCount, 1); assert.ok(incomplete.historySources.every(s => !s.complete));
  assert.equal(reconcileToolHistory([incomplete], options).records.find(r => r.toolId === 'hermes').totalTokens, 160);
  const check = new DatabaseSync(dbPath, { readOnly: true });
  assert.equal(check.prepare("SELECT COUNT(*) AS n FROM history_sources_v3 WHERE tool_id='hermes' AND parser_version=5").get().n, 1); check.close();
}));


test('JSONL recovery preserves UTF-8, CRLF, chunk boundaries and the final line without a newline', fixture(async root => {
  const file = path.join(root, 'chunk-edges.jsonl');
  const first = { value: 7, text: 'x'.repeat(65513) + '甲\\"tail' };
  const firstLine = JSON.stringify(first);
  const secondBytes = 131071 - Buffer.byteLength('\uFEFF' + firstLine + '\r\n');
  const second = JSON.stringify({ value: 8, text: 'y'.repeat(secondBytes - Buffer.byteLength(JSON.stringify({ value: 8, text: '' }))) });
  const fileBytes = Buffer.from('\uFEFF' + firstLine + '\r\n' + second + '\r\n' + JSON.stringify({ value: 9 }));
  assert.equal(fileBytes.indexOf(Buffer.from('甲')), 65535);
  assert.equal(fileBytes[131071], 13); assert.equal(fileBytes[131072], 10);
  fs.writeFileSync(file, fileBytes);
  const values = [], warnings = [];
  const stats = await streamJsonl(file, obj => values.push(obj.value), { maxLineBytes: 128, maxRecoveryLineBytes: 131072, recoverLargeObject: obj => ({ value: obj.value }), onWarning: code => warnings.push(code) });
  assert.deepEqual(values, [7, 8, 9]); assert.equal(stats.recoveredLargeLines, 2); assert.equal(stats.complete, true); assert.deepEqual(warnings, []);
  const raw = [];
  await streamJsonl(file, obj => raw.push(obj));
  assert.equal(raw[0].text, first.text); assert.equal(raw[1].text.length, JSON.parse(second).text.length);
}));

test('Codex locally recovers large telemetry and verifies non-telemetry without changing other readers', fixture(async root => {
  const file = writeRollout(root), padding = 'synthetic'.repeat(150000);
  const rows = [
    { type: 'session_meta', payload: { id: 'synthetic-session', padding } },
    { type: 'turn_context', payload: { model: 'gpt-5.4', padding } },
    { type: 'response_item', payload: { padding, type: 'token_count', note: 'embedded words are not root telemetry' } },
    { type: 'compacted', payload: { padding } },
    { type: 'event_msg', timestamp: '2026-11-30T00:00:00Z', payload: { type: 'token_count', padding, info: { total_token_usage: { input_tokens: 100, cached_input_tokens: 30, output_tokens: 20, total_tokens: 120 } } } },
  ];
  fs.writeFileSync(file, rows.map(row => JSON.stringify(row)).join('\n'));
  const r = await scanCodex(envFor(root));
  assert.equal(r.totalTokens, 120); assert.equal(r.cacheReadTokens, 30); assert.equal(r.historyCoverage.incompleteSources, 0); assert.ok(r.historySources.every(s => s.complete));
  assert.deepEqual(r.readDiagnostics, { ignoredLargeLines: 2, recoveredLargeLines: 3 }); assert.deepEqual(r.sourceWarnings, []);
  let calls = 0; const ordinary = await streamJsonl(file, () => calls++);
  assert.equal(LIMITS.lineBytes, 1048576); assert.equal(calls, 0); assert.equal(ordinary.oversizedLines, 5); assert.equal(ordinary.complete, false);
}));

test('Codex oversized, unknown and malformed records cannot overwrite complete history; clean correction can', fixture(async root => {
  const file = writeRollout(root), dbPath = path.join(root, 'history.sqlite'), options = { dbPath, envIds: ['host'] };
  assert.equal(reconcileToolHistory([await scanCodex(envFor(root))], options).records[0].totalTokens, 120);
  const header = [{ type: 'session_meta', payload: { id: 'synthetic-session' } }, { type: 'turn_context', payload: { model: 'gpt-5.4' } }].map(row => JSON.stringify(row)).join('\n');
  const corrected = JSON.stringify({ type: 'event_msg', timestamp: '2026-11-30T00:00:00Z', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 40, output_tokens: 0, total_tokens: 40 } } } });
  const write = middle => fs.writeFileSync(file, `${header}\n${middle}\n${corrected}`);
  const verifyIncomplete = async warning => {
    const raw = await scanCodex(envFor(root)); assert.ok(raw.sourceWarnings.includes(warning)); assert.equal(raw.historyCoverage.incompleteSources, 1); assert.ok(raw.historySources.every(s => !s.complete));
    assert.equal(reconcileToolHistory([raw], options).records[0].totalTokens, 120);
  };
  write(JSON.stringify({ type: 'response_item', payload: { text: 'x'.repeat(16 * 1024 * 1024) } }));
  await verifyIncomplete('jsonl-line-limit');
  write(JSON.stringify({ type: 'unknown_future_record', payload: { text: 'x'.repeat(1048576) } }));
  await verifyIncomplete('jsonl-line-limit');
  write(JSON.stringify({ type: 'response_item', payload: { text: 'x'.repeat(1048576) } }) + 'malformed-tail');
  await verifyIncomplete('jsonl-malformed');
  const skeleton = JSON.stringify({ type: 'response_item', payload: { text: '' } });
  const exactLimit = JSON.stringify({ type: 'response_item', payload: { text: 'x'.repeat(16 * 1024 * 1024 - Buffer.byteLength(skeleton)) } });
  assert.equal(Buffer.byteLength(exactLimit), 16 * 1024 * 1024); write(exactLimit);
  const complete = await scanCodex(envFor(root)); assert.equal(complete.readDiagnostics.ignoredLargeLines, 1); assert.equal(complete.historyCoverage.incompleteSources, 0); assert.deepEqual(complete.sourceWarnings, []);
  assert.equal(reconcileToolHistory([complete], options).records[0].totalTokens, 40);
}));


test('Codex candidate selection follows telemetry completeness instead of unrelated output count', fixture(async root => {
  const partialFile = writeRollout(root);
  const archive = path.join(root, '.codex', 'archived_sessions'); fs.mkdirSync(archive);
  const first = fs.readFileSync(partialFile, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  const second = { timestamp: '2026-11-30T01:00:00Z', type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 200, cached_input_tokens: 30, output_tokens: 40, total_tokens: 240 } } } };
  fs.writeFileSync(partialFile, [...first, ...Array.from({ length: 30 }, () => ({ type: 'response_item', payload: { text: 'unrelated synthetic output' } }))].map(row => JSON.stringify(row)).join('\n'));
  const completeFile = path.join(archive, 'complete.jsonl'); fs.writeFileSync(completeFile, [...first, second].map(row => JSON.stringify(row)).join('\n'));
  fs.utimesSync(completeFile, new Date('2026-11-28'), new Date('2026-11-28'));
  const r = await scanCodex(envFor(root)); assert.equal(r.totalTokens, 240); assert.equal(r.callsCount, 2); assert.equal(r.sessionsCount, 1);
}));

test('oversized Codex recovery rejects invalid UTF-8 even when replacement decoding would parse JSON', fixture(async root => {
  const file = writeRollout(root), small = fs.readFileSync(file);
  const prefix = Buffer.from('{"type":"response_item","payload":{"text":"' + 'x'.repeat(1048576));
  const invalid = Buffer.concat([prefix, Buffer.from([0xC3, 0x28]), Buffer.from('"}}\n')]);
  fs.writeFileSync(file, Buffer.concat([small, invalid]));
  const r = await scanCodex(envFor(root)); assert.ok(r.sourceWarnings.includes('jsonl-malformed')); assert.equal(r.readDiagnostics.ignoredLargeLines, 0); assert.equal(r.historyCoverage.incompleteSources, 1);
}));


function codexCumulativeEvent(timestamp, input, cacheRead, cacheWrite, output) {
  return { type: 'event_msg', ...(timestamp ? { timestamp } : {}), payload: { type: 'token_count', info: { total_token_usage: { input_tokens: input, cached_input_tokens: cacheRead, cache_write_input_tokens: cacheWrite, output_tokens: output, reasoning_output_tokens: 0, total_tokens: input + output } } } };
}
function usageView(r) {
  return { totalTokens: r.totalTokens, uncachedInputTokens: r.uncachedInputTokens, cacheReadTokens: r.cacheReadTokens, cacheWriteTokens: r.cacheWriteTokens,
    outputTokens: r.outputTokens, reasoningTokens: r.reasoningTokens, sessionsCount: r.sessionsCount, callsCount: r.callsCount, models: r.models, days: r.days };
}

test('Codex full scan and fresh replay share corrected counters, duplicates, same-time updates and resets', fixture(async root => {
  const file = writeRollout(root), t1 = '2026-11-30T00:00:00Z', t2 = '2026-11-30T01:00:00Z', t3 = '2026-11-30T02:00:00Z', t4 = '2026-11-30T03:00:00Z';
  const first = codexCumulativeEvent(t1, 100, 50, 10, 20), corrected = codexCumulativeEvent(t2, 140, 20, 5, 30);
  const cases = [
    { name: 'cache-read-and-write-decrease', events: [first, corrected], expected: [170, 115, 20, 5, 30, 2] },
    { name: 'same-total-reclassification', events: [first, codexCumulativeEvent(t2, 100, 20, 5, 20)], expected: [120, 75, 20, 5, 20, 1] },
    { name: 'same-time-last-correction', events: [first, codexCumulativeEvent(t1, 40, 5, 0, 10)], expected: [50, 35, 5, 0, 10, 1] },
    { name: 'exact-duplicates', events: [first, first, { ...first, timestamp: t2 }], expected: [120, 40, 50, 10, 20, 1] },
    { name: 'legitimate-reset', events: [first, codexCumulativeEvent(t2, 30, 10, 0, 5)], expected: [155, 60, 60, 10, 25, 2] },
    { name: 'corrections-within-each-reset', events: [first, corrected, codexCumulativeEvent(t3, 30, 10, 0, 5), codexCumulativeEvent(t4, 50, 5, 0, 10)], expected: [230, 160, 25, 5, 40, 4] },
  ];
  for (const { name, events, expected } of cases) {
    fs.writeFileSync(file, [{ type: 'session_meta', payload: { id: 'synthetic-session' } }, { type: 'turn_context', payload: { model: 'gpt-5.4' } }, ...events].map(row => JSON.stringify(row)).join('\n'));
    const raw = await scanCodex(envFor(root));
    const options = { dbPath: path.join(root, `${name}.sqlite`), envIds: ['host'] };
    const replay = reconcileToolHistory([raw], options).records[0];
    assert.deepEqual([raw.totalTokens, raw.uncachedInputTokens, raw.cacheReadTokens, raw.cacheWriteTokens, raw.outputTokens, raw.callsCount], expected, name);
    assert.deepEqual(usageView(raw), usageView(replay), name);
    assert.deepEqual(usageView(reconcileToolHistory([raw], options).records[0]), usageView(raw), `${name}: repeat import`);
  }
}));

test('Codex cross-day or mixed-model reclassification excludes uncertain attribution from daily usage', fixture(async root => {
  const file = writeRollout(root), prefix = [{ type: 'session_meta', payload: { id: 'synthetic-session' } }, { type: 'turn_context', payload: { model: 'gpt-5.4' } }];
  const first = codexCumulativeEvent('2026-11-29T00:00:00Z', 100, 50, 0, 20);
  for (const mixed of [false, true]) {
    const events = [...prefix, first, ...(mixed ? [{ type: 'turn_context', payload: { model: 'gpt-5.4-mini' } }] : []), codexCumulativeEvent('2026-11-30T00:00:00Z', 140, 20, 0, 30)];
    fs.writeFileSync(file, events.map(row => JSON.stringify(row)).join('\n'));
    const raw = await scanCodex(envFor(root)), options = { dbPath: path.join(root, `${mixed}.sqlite`), envIds: ['host'] };
    assert.equal(raw.totalTokens, 170); assert.deepEqual(raw.days, []); assert.ok(raw.sourceWarnings.includes('codex-cumulative-attribution-limited'));
    assert.equal(raw.models[0].rawModel, mixed ? 'unknown' : 'gpt-5.4');
    assert.deepEqual(usageView(reconcileToolHistory([raw], options).records[0]), usageView(raw));
    // Existing v4 cumulative records lack counterTotal but retain the provable disjoint counters.
    const db = new DatabaseSync(options.dbPath), row = db.prepare('SELECT source_key,observations FROM history_sources_v3').get();
    const source = JSON.parse(row.observations); for (const observation of source.observations) delete observation.counterTotal;
    db.prepare('UPDATE history_sources_v3 SET observations=? WHERE source_key=?').run(JSON.stringify(source), row.source_key); db.close();
    assert.deepEqual(usageView(reconcileToolHistory([], { ...options, persist: false }).records[0]), usageView(raw));
  }
}));

test('Codex undated cumulative corrections remain current-only and cannot overwrite complete history', fixture(async root => {
  const file = writeRollout(root), options = { dbPath: path.join(root, 'history.sqlite'), envIds: ['host'] };
  const prior = await scanCodex(envFor(root)); reconcileToolHistory([prior], options);
  const prefix = [{ type: 'session_meta', payload: { id: 'synthetic-session' } }, { type: 'turn_context', payload: { model: 'gpt-5.4' } }];
  fs.writeFileSync(file, [...prefix, codexCumulativeEvent(undefined, 100, 50, 0, 20), codexCumulativeEvent('2026-11-30T01:00:00Z', 100, 20, 0, 20)].map(row => JSON.stringify(row)).join('\n'));
  const raw = await scanCodex(envFor(root)); assert.equal(raw.totalTokens, 120); assert.deepEqual(raw.days, []); assert.ok(raw.historySources.every(source => !source.complete));
  assert.ok(raw.sourceWarnings.includes('codex-observation-identity-missing'));
  const freshOptions = { ...options, dbPath: path.join(root, 'fresh.sqlite') };
  assert.deepEqual(usageView(reconcileToolHistory([raw], freshOptions).records[0]), usageView(raw));
  assert.equal(reconcileToolHistory([], { ...freshOptions, persist: false }).records.length, 0);
  assert.deepEqual(usageView(reconcileToolHistory([raw], options).records[0]), usageView(prior));
}));

test('Codex explicit same-time zero correction replaces prior usage despite a nonzero index aggregate', fixture(async root => {
  const file = writeRollout(root), options = { dbPath: path.join(root, 'history.sqlite'), envIds: ['host'] };
  reconcileToolHistory([await scanCodex(envFor(root))], options);
  const db = new DatabaseSync(path.join(root, '.codex', 'state_5.sqlite')); db.exec("CREATE TABLE threads(id TEXT,tokens_used INTEGER,model TEXT); INSERT INTO threads VALUES('synthetic-session',120,'gpt-5.4')"); db.close();
  const prefix = [{ type: 'session_meta', payload: { id: 'synthetic-session' } }, { type: 'turn_context', payload: { model: 'gpt-5.4' } }];
  fs.writeFileSync(file, [...prefix, codexCumulativeEvent('2026-11-30T00:00:00Z', 0, 0, 0, 0)].map(row => JSON.stringify(row)).join('\n'));
  const zero = await scanCodex(envFor(root)); assert.equal(zero.totalTokens, 0); assert.equal(zero.unsplitTokens, 0); assert.equal(zero.historySources.length, 1); assert.ok(zero.historySources[0].complete);
  assert.deepEqual(usageView(reconcileToolHistory([zero], options).records[0]), usageView(zero));
  assert.equal(reconcileToolHistory([], { ...options, persist: false }).records[0].totalTokens, 0);
  fs.writeFileSync(file, [...prefix, { type: 'event_msg', timestamp: '2026-11-30T00:00:00Z', payload: { type: 'token_count', info: { total_token_usage: { total_tokens: 0 } } } }].map(row => JSON.stringify(row)).join('\n'));
  const ambiguous = await scanCodex(envFor(root)); assert.equal(ambiguous.unsplitTokens, 120); assert.ok(ambiguous.sourceWarnings.includes('invalid-numeric-values'));
}));

test('Hermes counts each billed task row once and reconciles a corrected complete snapshot', fixture(root => {
  const sourceDir = path.join(root, '.hermes');
  fs.mkdirSync(sourceDir);
  const source = path.join(sourceDir, 'state.db');
  const db = new DatabaseSync(source);
  const options = { dbPath: path.join(root, 'history.sqlite'), envIds: ['host'] };
  const scan = () => scanHermes(envFor(root));
  try {
    db.exec(`CREATE TABLE session_model_usage(session_id TEXT, model TEXT, billing_provider TEXT, task TEXT,
      api_call_count INTEGER, input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER,
      cache_write_tokens INTEGER, reasoning_tokens INTEGER, actual_cost_usd REAL,
      PRIMARY KEY(session_id,model,billing_provider,task));
      INSERT INTO session_model_usage VALUES
        ('session-a','gpt-5.4','provider','main',2,100,20,500,5,3,0.15),
        ('session-a','gpt-5.4','provider','background',1,15,7,50,2,1,NULL);`);
    const before = scan();
    assert.equal(before.totalTokens, 699);
    assert.equal(before.sessionsCount, 1);
    assert.equal(before.callsCount, 3);
    assert.equal(before.reasoningTokens, 4);
    assert.equal(before.directCostCount, 1);
    assert.equal(before.estCacheReadTokens, 50);
    assert.equal(before.historySources[0].observations.length, 2);
    assert.equal(reconcileToolHistory([before], options).records[0].totalTokens, 699);
    assert.equal(reconcileToolHistory([scan()], options).records[0].totalTokens, 699);
    db.exec("UPDATE session_model_usage SET input_tokens=10 WHERE task='background'");
    assert.equal(reconcileToolHistory([scan()], options).records[0].totalTokens, 694);
    db.exec("DELETE FROM session_model_usage WHERE task='background'");
    const corrected = reconcileToolHistory([scan()], options).records[0];
    assert.equal(corrected.totalTokens, 625);
    assert.equal(corrected.sessionsCount, 1);
    assert.equal(corrected.callsCount, 2);
  } finally { db.close(); }
}));

function hermesResidualDatabase(root) {
  fs.mkdirSync(path.join(root, '.hermes'));
  const db = new DatabaseSync(path.join(root, '.hermes', 'state.db'));
  db.exec(`CREATE TABLE sessions(id TEXT, model TEXT, api_call_count INTEGER, input_tokens INTEGER,
    output_tokens INTEGER, cache_read_tokens INTEGER, cache_write_tokens INTEGER, reasoning_tokens INTEGER, actual_cost_usd REAL);
    CREATE TABLE session_model_usage(session_id TEXT, model TEXT, billing_provider TEXT, api_call_count INTEGER,
    input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER, cache_write_tokens INTEGER, reasoning_tokens INTEGER, actual_cost_usd REAL);
    INSERT INTO sessions VALUES ('session-a','gpt-5.4',3,200,40,0,0,10,2);
    INSERT INTO session_model_usage VALUES
      ('session-a','gpt-5.4','provider-a',1,60,10,0,0,2,0.4),
      ('session-a','gpt-5.4','provider-b',1,40,10,0,0,3,0.6);`);
  return db;
}

test('Hermes restores a reliable recorded cost residual without also estimating those tokens', fixture(root => {
  const db = hermesResidualDatabase(root);
  const scan = () => scanHermes(envFor(root));
  try {
    const known = scan();
    assert.equal(known.totalTokens, 240);
    assert.equal(known.callsCount, 3);
    assert.equal(known.reasoningTokens, 10);
    assert.equal(known.directUsdCost, 2);
    assert.equal(known.estUncachedInputTokens, 0);
    assert.equal(known.estOutputTokens, 0);
    const options = { dbPath: path.join(root, 'history.sqlite'), envIds: ['host'] };
    assert.equal(reconcileToolHistory([known], options).records[0].directUsdCost, 2);
    assert.equal(reconcileToolHistory([scan()], options).records[0].directUsdCost, 2);

    for (const detailCost of [null, -1, 'invalid']) {
      db.prepare("UPDATE session_model_usage SET actual_cost_usd=? WHERE billing_provider='provider-b'").run(detailCost);
      const incomplete = scan();
      assert.equal(incomplete.directUsdCost, 0.4);
      assert.equal(incomplete.estUncachedInputTokens, 140);
      assert.equal(incomplete.estOutputTokens, 30);
      assert.equal(incomplete.callsCount, 3);
    }
    db.exec("UPDATE session_model_usage SET actual_cost_usd=0.6 WHERE billing_provider='provider-b'");
    for (const sessionCost of [null, -1, 'invalid', 0.5]) {
      db.prepare('UPDATE sessions SET actual_cost_usd=?').run(sessionCost);
      const untrustedTotal = scan();
      assert.equal(untrustedTotal.directUsdCost, 1);
      assert.equal(untrustedTotal.estUncachedInputTokens, 100);
      assert.equal(untrustedTotal.estOutputTokens, 20);
      assert.equal(untrustedTotal.callsCount, 3);
    }
    db.exec('UPDATE sessions SET actual_cost_usd=1');
    const zeroResidualCost = scan();
    assert.equal(zeroResidualCost.directUsdCost, 1);
    assert.equal(zeroResidualCost.estUncachedInputTokens, 0);
    assert.equal(zeroResidualCost.estOutputTokens, 0);
  } finally { db.close(); }
}));

test('Hermes preserves call, reasoning and recorded cost residuals without a token residual', fixture(root => {
  const db = hermesResidualDatabase(root);
  const scan = () => scanHermes(envFor(root));
  try {
    db.exec('UPDATE sessions SET input_tokens=100,output_tokens=20');
    const residual = scan();
    assert.equal(residual.totalTokens, 120);
    assert.equal(residual.callsCount, 3);
    assert.equal(residual.reasoningTokens, 10);
    assert.equal(residual.directUsdCost, 2);
    assert.equal(residual.sessionsCount, 1);

    db.exec('UPDATE sessions SET actual_cost_usd=NULL,reasoning_tokens=5');
    const callsOnly = scan();
    assert.equal(callsOnly.callsCount, 3);
    assert.equal(callsOnly.directUsdCost, 1);
    assert.equal(callsOnly.unmeasuredCallCount, 1);

    db.exec('UPDATE sessions SET api_call_count=2,reasoning_tokens=10');
    const reasoningOnly = scan();
    assert.equal(reasoningOnly.reasoningTokens, 10);
    assert.equal(reasoningOnly.totalTokens, 120);
    assert.equal(reasoningOnly.directUsdCost, 1);

    db.exec('UPDATE sessions SET reasoning_tokens=5,actual_cost_usd=2');
    const costOnly = scan();
    assert.equal(costOnly.directUsdCost, 2);
    assert.equal(costOnly.callsCount, 2);
    assert.equal(costOnly.totalTokens, 120);
    assert.equal(costOnly.estUncachedInputTokens, 0);
  } finally { db.close(); }
}));
