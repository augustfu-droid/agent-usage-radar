import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { discoverEnvironments } from '../src/utils/wsl-discovery.mjs';
import { assertZeroPii } from '../src/utils/sanitize.mjs';
import { scanCodex } from '../src/adapters/codex.mjs';
import { scanHermes } from '../src/adapters/hermes.mjs';
import { scanClineFamily } from '../src/adapters/cline-family.mjs';
import { scanWorkBuddy } from '../src/adapters/workbuddy.mjs';
import { scanDoubaoWork, scanTraeCn, scanCursorAndIdeMatrix } from '../src/adapters/doubao-trae-universal.mjs';

// These fixtures verify layouts on any host, not macOS runtime permissions or APFS.
const privateMarker = 'SyntheticMacPrivateUser';
function fixture(fn) {
  return async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-macos-synthetic-'));
    const home = path.join(root, 'Users', privateMarker);
    fs.mkdirSync(home, { recursive: true });
    try { await fn(home, root); } finally {
      assert.ok(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep));
      fs.rmSync(root, { recursive: true, force: true });
    }
  };
}
function macEnv(home, options = {}) {
  const envs = discoverEnvironments({ platform: 'darwin', homeDir: home,
    listDistros: () => { throw new Error('macOS must not enumerate WSL'); }, ...options });
  assert.equal(envs.length, 1);
  return envs[0];
}
function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}
function database(file, sql) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  try { db.exec(sql); } finally { db.close(); }
}
function snapshot(root) {
  const result = [];
  function walk(dir) {
    for (const name of fs.readdirSync(dir).sort()) {
      const item = path.join(dir, name), stat = fs.statSync(item);
      result.push([path.relative(root, item), stat.isDirectory() ? 'directory'
        : crypto.createHash('sha256').update(fs.readFileSync(item)).digest('hex')]);
      if (stat.isDirectory()) walk(item);
    }
  }
  walk(root); return result;
}

test('macOS discovery maps Application Support, all known editor variants and stable anonymous host identity', fixture(home => {
  const before = snapshot(home), env = macEnv(home);
  const support = path.join(home, 'Library', 'Application Support');
  assert.equal(env.platform, 'darwin'); assert.equal(env.label, 'Host (darwin)');
  assert.equal(env.isWsl, false); assert.equal(env.appData, support); assert.equal(env.localAppData, '');
  assert.match(env.envId, /^host:[0-9a-f]{24}$/);
  assert.equal(env.envId, macEnv(home).envId);
  assert.deepEqual(env.configRoots, [
    ...['Code', 'Code - Insiders', 'Cursor', 'Windsurf', 'WorkBuddy', 'CodeBuddy CN', 'CodeBuddy', 'Antigravity', 'Antigravity IDE', 'Trae CN', 'Trae']
      .map(name => path.join(support, name, 'User', 'globalStorage')),
    path.join(support, 'CherryStudio'), path.join(support, 'xyz.chatboxapp.app'),
  ]);
  assert.deepEqual(snapshot(home), before, 'discovery creates no source folders');
  assert.ok(assertZeroPii({ envId: env.envId, label: env.label, platform: env.platform }, [privateMarker]));
}));

test('platform injection isolates Windows variables, honors empty overrides and preserves Windows/Linux/WSL layouts', fixture(home => {
  const beforeApp = process.env.APPDATA, beforeLocal = process.env.LOCALAPPDATA;
  try {
    process.env.APPDATA = path.join(home, 'synthetic-win-roaming');
    process.env.LOCALAPPDATA = path.join(home, 'synthetic-win-local');
    assert.equal(macEnv(home).appData, path.join(home, 'Library', 'Application Support'));
    assert.equal(macEnv(home).localAppData, '');
    const empty = macEnv(home, { appData: '', localAppData: '' });
    assert.equal(empty.appData, ''); assert.deepEqual(empty.configRoots, []);
    const custom = macEnv(home, { appData: path.join(home, 'custom-support') });
    assert.ok(custom.configRoots.every(p => p.startsWith(custom.appData + path.sep)));
    const windows = discoverEnvironments({ platform: 'win32', homeDir: home, includeWsl: false })[0];
    assert.equal(windows.appData, process.env.APPDATA); assert.equal(windows.localAppData, process.env.LOCALAPPDATA);
    assert.ok(windows.configRoots.includes(path.join(windows.localAppData, 'DoubaoWork')));
    const winEmpty = discoverEnvironments({ platform: 'win32', homeDir: home, includeWsl: false, appData: '', localAppData: '' })[0];
    assert.equal(winEmpty.appData, ''); assert.equal(winEmpty.localAppData, ''); assert.deepEqual(winEmpty.configRoots, []);
    const linux = discoverEnvironments({ platform: 'linux', homeDir: home, listDistros: () => { throw new Error('Linux WSL probe'); } })[0];
    assert.equal(linux.appData, ''); assert.equal(linux.localAppData, '');
    assert.ok(linux.configRoots.includes(path.join(home, '.config', 'Code', 'User', 'globalStorage')));
    const wsl = discoverEnvironments({ platform: 'win32', homeDir: home, appData: '', localAppData: '',
      listDistros: () => ['SyntheticDistro'], defaultUser: () => 'synthetic', resolveHome: () => '/home/synthetic', exists: () => true });
    assert.equal(wsl.length, 2); assert.equal(wsl[1].platform, 'linux'); assert.equal(wsl[1].isWsl, true);
    assert.match(wsl[1].envId, /^wsl:[0-9a-f]{24}$/);

  } finally {
    if (beforeApp === undefined) delete process.env.APPDATA; else process.env.APPDATA = beforeApp;
    if (beforeLocal === undefined) delete process.env.LOCALAPPDATA; else process.env.LOCALAPPDATA = beforeLocal;
  }
}));

test('macOS WorkBuddy and both CodeBuddy desktop names remain presence-only without telemetry', fixture(home => {
  for (const name of ['WorkBuddy', 'CodeBuddy', 'CodeBuddy CN']) {
    const isolatedHome = path.join(home, name), env = macEnv(isolatedHome);
    fs.mkdirSync(path.join(env.appData, name), { recursive: true });
    const before = snapshot(isolatedHome), result = scanWorkBuddy(env);
    assert.equal(result.installed, true); assert.equal(result.precision, 'activity_only');
    assert.equal(result.totalTokens, 0); assert.equal(result.creditsUsed, 0);
    assert.equal(result.callsCount, 0); assert.equal(result.sessionsCount, 0); assert.equal(result.tasksCount, 0);
    assert.match(result.notes, /unverified/);
    assert.ok(assertZeroPii(result, [privateMarker]));
    assert.deepEqual(snapshot(isolatedHome), before);
  }
}));

test('macOS Cursor and both Trae desktop names detect presence without assuming dot directories or usage', fixture(home => {
  for (const name of ['Cursor', 'Trae', 'Trae CN']) {
    const isolatedHome = path.join(home, name), env = macEnv(isolatedHome);
    fs.mkdirSync(path.join(env.appData, name), { recursive: true });
    const before = snapshot(isolatedHome);
    const result = name === 'Cursor' ? scanCursorAndIdeMatrix(env).find(r => r.toolId === 'cursor') : scanTraeCn(env);
    assert.equal(result.installed, true); assert.equal(result.precision, 'activity_only');
    assert.equal(result.totalTokens, 0); assert.equal(result.callsCount, 0); assert.equal(result.tasksCount, 0);
    assert.ok(assertZeroPii(result, [privateMarker])); assert.deepEqual(snapshot(isolatedHome), before);
  }
}));

test('macOS CherryStudio and Chatbox reuse activity detection without token or price assumptions', fixture(home => {
  for (const name of ['CherryStudio', 'xyz.chatboxapp.app']) {
    const isolatedHome = path.join(home, name), env = macEnv(isolatedHome);
    fs.mkdirSync(path.join(env.appData, name), { recursive: true });
    const result = scanCursorAndIdeMatrix(env).find(r => r.toolId === 'cherry-studio');
    assert.equal(result.installed, true); assert.equal(result.precision, 'activity_only');
    assert.equal(result.totalTokens, 0); assert.equal(result.creditsUsed, 0);
    assert.ok(assertZeroPii(result, [privateMarker]));
  }
}));

test('macOS keeps home-based activity and ignores Windows-only desktop paths', fixture(home => {
  const env = macEnv(home, { localAppData: path.join(home, 'synthetic-win-local') });
  write(path.join(env.localAppData, 'DoubaoWork', 'User Data', 'sdk_storage', 'log', 'saman_2026.1130.log'), 'synthetic opaque data');
  fs.mkdirSync(path.join(env.appData, 'DoubaoWork'), { recursive: true });
  assert.equal(scanDoubaoWork(env).installed, false);
  fs.mkdirSync(path.join(env.localAppData, 'Kiro-Cli'), { recursive: true });
  assert.ok(!scanCursorAndIdeMatrix(env).some(record => record.toolId === 'aws-kiro' && record.installed));
  fs.mkdirSync(path.join(home, 'DoubaoWork', 'chats', 'synthetic-chat'), { recursive: true });
  const before = snapshot(home), result = scanDoubaoWork(env);
  assert.equal(result.installed, true); assert.equal(result.precision, 'activity_only');
  assert.equal(result.sessionsCount, 1); assert.equal(result.tasksCount, 0); assert.equal(result.totalTokens, 0);
  assert.ok(assertZeroPii(result, [privateMarker])); assert.deepEqual(snapshot(home), before);
}));

test('Mac-shaped home reads existing Codex/Hermes/Cline formats and WorkBuddy activity without modifying sources or exposing identities', fixture(async home => {
  const env = macEnv(home);
  const events = [
    { type: 'session_meta', payload: { id: privateMarker } },
    { type: 'turn_context', payload: { model: 'gpt-5.4' } },
    { timestamp: '2026-11-30T00:00:00Z', type: 'event_msg', payload: { type: 'token_count', info: {
      total_token_usage: { input_tokens: 100, cached_input_tokens: 30, output_tokens: 20, total_tokens: 120 },
    } } },
  ];
  write(path.join(home, '.codex', 'sessions', 'synthetic.jsonl'), events.map(e => JSON.stringify(e)).join('\n') + '\n');
  database(path.join(home, '.hermes', 'state.db'), `CREATE TABLE sessions(id TEXT,model TEXT,api_call_count INTEGER,input_tokens INTEGER,output_tokens INTEGER,cache_read_tokens INTEGER,cache_write_tokens INTEGER,reasoning_tokens INTEGER,actual_cost_usd REAL);
    INSERT INTO sessions VALUES('${privateMarker}','gpt-5.4',1,10,5,3,2,0,NULL)`);
  const clineTask = path.join(env.appData, 'Code - Insiders', 'User', 'globalStorage', 'saoudrizwan.claude-dev', 'tasks', privateMarker);
  write(path.join(clineTask, 'ui_messages.json'), JSON.stringify([{ say: 'api_req_started', ts: 1795996800000,
    text: JSON.stringify({ model: 'gpt-5.4', tokensIn: 5, cacheReads: 3, tokensOut: 4 }) }]));
  database(path.join(home, '.cline', 'data', 'db', 'sessions.db'), `CREATE TABLE schedule_executions(id TEXT,started_at TEXT,tokens_used INTEGER,cost_usd REAL);
    INSERT INTO schedule_executions VALUES('${privateMarker}','2026-11-30',8,0)`);
  database(path.join(home, '.workbuddy', 'workbuddy.db'), `CREATE TABLE sessions(id TEXT,model TEXT,created_at TEXT,updated_at TEXT);
    INSERT INTO sessions VALUES('${privateMarker}','gpt-5.4','2026-11-30','2026-11-30')`);
  const before = snapshot(home);
  const codex = await scanCodex(env), hermes = scanHermes(env), cline = scanClineFamily(env).find(r => r.toolId === 'cline'), wb = scanWorkBuddy(env);
  assert.equal(codex.totalTokens, 120); assert.equal(codex.cacheReadTokens, 30);
  assert.equal(hermes.totalTokens, 20); assert.equal(hermes.sourceType, 'sqlite-readonly'); assert.equal(hermes.days.length, 0);
  assert.equal(cline.totalTokens, 20); assert.equal(cline.unsplitTokens, 8);
  assert.equal(wb.sessionsCount, 1); assert.equal(wb.totalTokens, 0); assert.equal(wb.creditsUsed, 0); assert.equal(wb.precision, 'activity_only');
  for (const result of [codex, hermes, cline]) assert.equal(result.precision, 'exact_tokens');
  for (const result of [codex, hermes, cline, wb]) {
    assert.deepEqual(result.sourceWarnings, []); assert.ok(assertZeroPii(result, [privateMarker]));
  }
  assert.deepEqual(snapshot(home), before, 'source contents and folder inventory are unchanged');
}));

test('Mac Doubao SDK counts dated log activity without treating files or repair logs as calls or tasks', fixture(home => {
  const env = macEnv(home);
  const logs = path.join(env.appData, 'DoubaoWork', 'sdk_storage', 'log');
  for (const name of ['saman_2026.1129.0.log', 'saman_2026.1129.1.log',
    'saman_2026.1130.0.log', 'saman_repair_2026.1201.0.log', 'notes.log']) {
    write(path.join(logs, name), privateMarker);
  }
  const before = snapshot(home);
  const result = scanDoubaoWork(env);
  assert.equal(result.installed, true);
  assert.equal(result.precision, 'activity_only');
  assert.match(result.notes, /3 SDK logs across 2 active days/);
  assert.deepEqual([result.totalTokens, result.sessionsCount, result.callsCount, result.tasksCount, result.creditsUsed], [0, 0, 0, 0, 0]);
  assert.ok(assertZeroPii(result, [privateMarker]));
  assert.deepEqual(snapshot(home), before);
}));

test('Cline schedule execution_id retains the same source across repeat scans and corrections', fixture(home => {
  const env = macEnv(home);
  const source = path.join(home, '.cline', 'data', 'db', 'sessions.db');
  database(source, `CREATE TABLE schedule_executions(execution_id TEXT PRIMARY KEY, started_at TEXT, tokens_used INTEGER, cost_usd REAL);
    INSERT INTO schedule_executions VALUES('private-synthetic-id','2026-11-30',10,0)`);
  const scan = () => scanClineFamily(env).find(tool => tool.toolId === 'cline');
  const first = scan();
  assert.equal(first.unsplitTokens, 10);
  assert.equal(first.historyCoverage.identifiableSources, 1);
  assert.equal(first.historyCoverage.transientObservations, 0);
  const db = new DatabaseSync(source);
  try { db.exec('UPDATE schedule_executions SET tokens_used=8'); } finally { db.close(); }
  const corrected = scan();
  assert.equal(corrected.totalTokens, 8);
  assert.equal(corrected.historySources[0].sourceKey, first.historySources[0].sourceKey);
  assert.ok(assertZeroPii(corrected, ['private-synthetic-id']));
}));

test('Antigravity IDE macOS global storage discovers installed extensions alongside the older layout', fixture(home => {
  const support = path.join(home, 'Library', 'Application Support');
  const installed = path.join(support, 'Antigravity IDE', 'User', 'globalStorage', 'github.copilot-chat');
  fs.mkdirSync(installed, { recursive: true });
  const record = scanCursorAndIdeMatrix(macEnv(home)).find(tool => tool.toolId === 'github-copilot');
  assert.equal(record?.installed, true);
  assert.equal(record.totalTokens, 0);
}));
