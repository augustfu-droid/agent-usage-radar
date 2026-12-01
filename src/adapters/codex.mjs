/**
 * OpenAI Codex (Desktop App + CLI) Adapter.
 * Sources: ~/.codex/state_5.sqlite (`threads`), `rollout_path` JSONL, ~/.codex/sessions and
 * ~/.codex/archived_sessions JSONL.
 *
 * Rules (per Codex round-1 review):
 *  1. `input_tokens` INCLUDES `cached_input_tokens` -> uncached = input - cached - cache_write.
 *  2. Usage is the DIFF of cumulative `total_token_usage` snapshots, bucketed by the event's own
 *     timestamp and the active `turn_context` model (so cross-day / mixed-model sessions split).
 *  3. A session id can appear in the index, `sessions/` and `archived_sessions/`. We parse every
 *     candidate and keep the one with the most complete telemetry (complete read, valid cumulative observation count, then file recency) instead of
 *     letting an incomplete index/copy shadow a complete archive.
 *  4. If a thread has ONLY an aggregate (`tokens_used`) and no rollout telemetry, the total is kept
 *     as `unsplit` tokens. It is never split into invented input/cache/output ratios.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createToolAccumulator, streamJsonl, toDayIso, LIMITS, anonymousKey, walkSourceFiles, reduceCumulativeObservations } from './_base.mjs';
import { publicModelId } from '../pricing/catalog.mjs';
import { withSafeSqlite, tableExists, getTableColumns, boundedRows } from '../utils/sqlite-safe.mjs';

const CODEX_RECOVERY_LINE_BYTES = 16 * 1024 * 1024;
const USAGE_FIELDS = ['input_tokens', 'cached_input_tokens', 'cache_write_input_tokens', 'output_tokens', 'reasoning_output_tokens', 'total_tokens'];
function validCumulativeUsage(usage) {
  return usage && typeof usage === 'object' && !Array.isArray(usage)
    && ['input_tokens', 'output_tokens', 'total_tokens'].every(key => Number.isSafeInteger(usage[key]) && usage[key] >= 0)
    && USAGE_FIELDS.every(key => usage[key] === undefined || (Number.isSafeInteger(usage[key]) && usage[key] >= 0))
    && (usage.cached_input_tokens || 0) + (usage.cache_write_input_tokens || 0) <= usage.input_tokens
    && Number.isSafeInteger(usage.input_tokens + usage.output_tokens);
}
function recoverLargeCodexObject(obj) {
  // Classification uses the entire parsed JSON structure, never an untrusted prefix or substring.
  if (obj.type === 'response_item' || obj.type === 'compacted') return 'ignore';
  if (obj.type === 'session_meta' && typeof obj.payload?.id === 'string' && obj.payload.id.length > 0 && obj.payload.id.length <= 512) {
    return { type: obj.type, payload: { id: obj.payload.id } };
  }
  if (['turn_context', 'token_usage_record'].includes(obj.type) && typeof obj.payload?.model === 'string' && obj.payload.model.length > 0 && obj.payload.model.length <= 160) {
    return { type: obj.type, payload: { model: publicModelId(obj.payload.model) } };
  }
  if (obj.type === 'event_msg' && obj.payload?.type === 'token_count') {
    const usage = obj.payload.info?.total_token_usage;
    if (!validCumulativeUsage(usage)) return null;
    if (typeof obj.timestamp !== 'string' || obj.timestamp.length > 80 || !Number.isFinite(Date.parse(obj.timestamp))) return null;
    return { type: obj.type, timestamp: obj.timestamp, payload: { type: 'token_count', info: { total_token_usage: Object.fromEntries(USAGE_FIELDS.filter(key => usage[key] !== undefined).map(key => [key, usage[key]])) } } };
  }
  return null;
}

function remapWslPathIfNeeded(rawPath, env) {
  if (typeof rawPath !== 'string') return '';
  let candidate = rawPath;
  if (env.isWsl && rawPath.startsWith('/')) {
    const linuxHome = env.linuxHome;
    if (!linuxHome || !rawPath.startsWith(`${linuxHome}/`)) return '';
    candidate = path.join(env.homeDir, ...rawPath.slice(linuxHome.length + 1).split('/'));
  }
  const root = normalizePathKey(env.homeDir), resolved = normalizePathKey(candidate);
  if (!resolved.startsWith(root + path.sep)) return '';
  return fs.existsSync(candidate) ? candidate : '';
}

function normalizePathKey(p) {
  try {
    const real = fs.realpathSync(p);
    return process.platform === 'win32' ? real.toLowerCase() : real;
  } catch {
    const res = path.resolve(p);
    return process.platform === 'win32' ? res.toLowerCase() : res;
  }
}

async function parseRollout(filePath, onWarning, fallbackModel = () => 'unknown') {
  let sessionId = null, currentModel = 'unknown', telemetryComplete = true;
  const events = [];
  const stats = await streamJsonl(filePath, obj => {
    if (obj.type === 'session_meta' && obj.payload?.id) sessionId = String(obj.payload.id);
    else if (['turn_context', 'token_usage_record'].includes(obj.type) && obj.payload?.model) currentModel = publicModelId(obj.payload.model);
    else if (obj.type === 'event_msg' && obj.payload?.type === 'token_count' && obj.payload?.info?.total_token_usage) {
      const total = obj.payload.info.total_token_usage;
      if (!validCumulativeUsage(total)) { telemetryComplete = false; onWarning('invalid-numeric-values'); return; }
      const observedAt = Date.parse(obj.timestamp);
      if (!Number.isFinite(observedAt)) { telemetryComplete = false; onWarning('codex-observation-identity-missing'); }
      events.push({ observedAt, model: currentModel, total });
    }
  }, { onWarning, maxRecoveryLineBytes: CODEX_RECOVERY_LINE_BYTES, recoverLargeObject: recoverLargeCodexObject });
  const observations = events.map((event, index) => {
    const n = key => event.total[key] || 0;
    return { observationKey: anonymousKey(Number.isFinite(event.observedAt) ? String(event.observedAt) : `undated:${index}`),
      observedAt: Number.isFinite(event.observedAt) ? event.observedAt : null, counterTotal: event.total.total_tokens,
      usage: { model: event.model === 'unknown' ? publicModelId(fallbackModel(sessionId)) : event.model, day: toDayIso(event.observedAt),
        sessions: 0, calls: 0, tasks: 0, uncachedInput: n('input_tokens') - n('cached_input_tokens') - n('cache_write_input_tokens'),
        cacheRead: n('cached_input_tokens'), cacheWrite: n('cache_write_input_tokens'), output: n('output_tokens'), reasoning: n('reasoning_output_tokens'),
        unsplit: 0, credits: 0, usdCost: null, creditsKnown: false, creditsUnknown: false } };
  });
  const reduced = reduceCumulativeObservations(observations);
  if (reduced.attributionLimited) onWarning('codex-cumulative-attribution-limited');
  const total = reduced.usages.reduce((sum, usage) => sum + usage.uncachedInput + usage.cacheRead + usage.cacheWrite + usage.output, 0);
  return { sessionId, total, complete: stats.complete && telemetryComplete, telemetryCount: reduced.observations.filter(o => Number.isFinite(o.observedAt)).length,
    readStats: { ignoredLargeLines: stats.ignoredLargeLines, recoveredLargeLines: stats.recoveredLargeLines }, observations: reduced.observations, usages: reduced.usages };
}

export async function scanCodex(env) {
  const codexDir = path.join(env.homeDir, '.codex');
  const acc = createToolAccumulator({
    toolId: 'codex',
    toolName: 'OpenAI Codex (Desktop & CLI)',
    category: 'coding_agent',
    envId: env.envId,
    precision: 'exact_tokens',
  });

  if (!fs.existsSync(codexDir)) return acc.finalize();
  acc.markInstalled();

  const seenPaths = new Set();
  const files = []; // { path, dbId }
  const threadsById = new Map();

  for (const dbName of ['state_5.sqlite', 'state.sqlite']) {
    const dbPath = path.join(codexDir, dbName);
    if (!fs.existsSync(dbPath)) continue;
    withSafeSqlite(dbPath, (db) => {
      if (!tableExists(db, 'threads')) return;
      const cols = getTableColumns(db, 'threads');
      if (!cols.has('id')) { acc.warn('codex-index-missing-identity'); return; }
      const selectCols = ['id', 'rollout_path', 'tokens_used', 'updated_at', 'created_at']
        .concat(cols.has('model') ? ['model'] : []);
      for (const r of boundedRows(db.prepare(`SELECT ${selectCols.filter(c => cols.has(c)).join(', ')} FROM threads`), { onWarning: acc.warn })) {
        if (r.id == null || r.id === '') { acc.warn('codex-index-missing-identity'); continue; }
        threadsById.set(String(r.id), r);
        const rp = remapWslPathIfNeeded(r.rollout_path, env);
        if (rp) {
          const k = normalizePathKey(rp);
          if (!seenPaths.has(k)) { seenPaths.add(k); files.push({ path: rp, dbId: String(r.id) }); }
        }
      }
    }, { onWarning: () => acc.warn('codex-index-unreadable') });
  }

  for (const dir of [path.join(codexDir, 'sessions'), path.join(codexDir, 'archived_sessions')]) {
    for (const sf of walkSourceFiles(dir, (name) => name.endsWith('.jsonl'), acc.warn)) {
      const k = normalizePathKey(sf);
      if (seenPaths.has(k)) continue;
      seenPaths.add(k);
      files.push({ path: sf, dbId: null });
    }
  }

  if (files.length >= LIMITS.files) acc.warn('file-count-limit');
  // Parse every candidate; per session id keep the most complete telemetry.
  const best = new Map();
  const readDiagnostics = { ignoredLargeLines: 0, recoveredLargeLines: 0 };
  let anon = 0;
  for (const f of files) {
    const parsed = await parseRollout(f.path, acc.warn, sid => threadsById.get(sid || f.dbId)?.model || 'unknown');
    readDiagnostics.ignoredLargeLines += parsed.readStats.ignoredLargeLines;
    readDiagnostics.recoveredLargeLines += parsed.readStats.recoveredLargeLines;
    try { parsed.modified = fs.statSync(f.path).mtimeMs; } catch { acc.warn('codex-rollout-unreadable'); continue; }
    if (!parsed.observations.length) continue;
    const sid = parsed.sessionId || f.dbId || `anon-${anon++}`;
    parsed.identified = Boolean(parsed.sessionId || f.dbId);
    const cur = best.get(sid);
    if (!cur || (parsed.complete && !cur.complete) || (parsed.complete === cur.complete && (parsed.telemetryCount > cur.telemetryCount || (parsed.telemetryCount === cur.telemetryCount && parsed.modified >= cur.modified)))) best.set(sid, parsed);
  }

  const cumulativeSources = new Map();
  for (const [sid, parsed] of best) {
    for (const [index, usage] of parsed.usages.entries()) {
      acc.addUsage({ ...usage, sourceId: parsed.identified ? sid : undefined, observationId: `derived:${index}` });
    }
    if (!parsed.complete && parsed.identified) acc.markSourceIncomplete(sid);
    if (parsed.identified && parsed.observations.length && parsed.observations.every(o => Number.isFinite(o.observedAt))) {
      const source = { sourceKey: anonymousKey('codex', env.envId, String(sid)), complete: parsed.complete, quality: 'detail', mode: 'cumulative', observations: parsed.observations };
      cumulativeSources.set(source.sourceKey, source);
    } else if (parsed.identified) {
      acc.markSourceIncomplete(sid); acc.warn('codex-observation-identity-missing');
    }
  }

  // Threads with an aggregate only (rollout pruned): keep total as UNSPLIT, never invent ratios.
  let unsplitThreads = 0;
  for (const [sid, th] of threadsById) {
    if (best.has(sid)) continue;
    const tot = Number(th.tokens_used || 0);
    if (!(tot > 0)) continue;
    unsplitThreads += 1;
    acc.addUsage({
      sourceId: sid,
      sourceQuality: 'aggregate',
      model: th.model || 'unknown',
      day: null,
      sessions: 1,
      calls: 1,
      unsplit: tot,
    });
  }
  if (unsplitThreads > 0) {
    acc.markInstalled(`${unsplitThreads} thread(s) only have an aggregate total (rollout pruned): kept as unsplit tokens and left unpriced`);
  }

  if (readDiagnostics.ignoredLargeLines) acc.markInstalled(`${readDiagnostics.ignoredLargeLines} large non-telemetry JSON records verified and skipped`);
  if (readDiagnostics.recoveredLargeLines) acc.markInstalled(`${readDiagnostics.recoveredLargeLines} large telemetry JSON records recovered with bounded projection`);
  const result = acc.finalize();
  result.readDiagnostics = readDiagnostics;
  result.historySources = result.historySources.map(source => cumulativeSources.has(source.sourceKey) ? { ...cumulativeSources.get(source.sourceKey), complete: source.complete && cumulativeSources.get(source.sourceKey).complete } : source);
  result.historyCoverage.incompleteSources = result.historySources.filter(source => !source.complete).length;
  if (result.historyCoverage.incompleteSources) result.historyCoverage.status = 'partial';
  return result;
}
