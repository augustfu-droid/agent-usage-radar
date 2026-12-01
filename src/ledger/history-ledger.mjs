/** Identity-based history: replace known sources, retain absent sources; never infer rotation from totals. */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { getRadarHomeDir } from '../pricing/catalog.mjs';
import { createToolAccumulator, reduceCumulativeObservations } from '../adapters/_base.mjs';
import { sanitizeText } from '../utils/sanitize.mjs';
export const LEDGER_PARSER_VERSION = 4;
export const HERMES_LEDGER_PARSER_VERSION = 5;
const parserVersionFor = toolId => toolId === 'hermes' ? HERMES_LEDGER_PARSER_VERSION : LEDGER_PARSER_VERSION;
const parserVersionSql = `CASE WHEN tool_id='hermes' THEN ${HERMES_LEDGER_PARSER_VERSION} ELSE ${LEDGER_PARSER_VERSION} END`;
export function getHistoryDbPath() { return path.join(getRadarHomeDir(), 'history.sqlite'); }
const key = r => JSON.stringify([r.toolId, r.envId]);
const safe = v => sanitizeText(String(v ?? 'unknown')).slice(0, 160);
const metadata = r => ({ ...Object.fromEntries(['toolId', 'toolName', 'category', 'envId', 'precision', 'creditUnitLabel'].map(k => [k, safe(r[k] ?? '')])), ...(['sqlite-readonly', 'wsl-native-sqlite'].includes(r.sourceType) ? { sourceType: r.sourceType } : {}) });
const schema = `CREATE TABLE IF NOT EXISTS history_sources_v3 (tool_id TEXT NOT NULL, env_id TEXT NOT NULL, source_key TEXT NOT NULL, parser_version INTEGER NOT NULL, metadata TEXT NOT NULL, observations TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(tool_id, env_id, source_key));`;
function mergeSource(previous, incoming) {
  if (incoming.quality === 'aggregate' && previous?.quality === 'detail') return previous;
  if (!incoming.complete && previous) return previous;
  if (incoming.mode === 'cumulative' && previous?.mode === 'cumulative') {
    const observations = new Map(previous.observations.map(o => [o.observationKey, o]));
    for (const o of incoming.observations) observations.set(o.observationKey, o);
    return { quality: incoming.quality, mode: incoming.mode, observations: [...observations.values()] };
  }
  return { quality: incoming.quality || 'detail', mode: incoming.mode || 'replace', observations: incoming.observations };
}
function* sourceUsage(source, onWarning) {
  if (source.mode !== 'cumulative') { for (const o of source.observations) yield o.usage; return; }
  const reduced = reduceCumulativeObservations(source.observations);
  if (reduced.attributionLimited) onWarning('codex-cumulative-attribution-limited');
  yield* reduced.usages;
}

export function reconcileToolHistory(records, { envIds = [...new Set(records.map(r => r.envId))], dbPath = getHistoryDbPath(), persist = true } = {}) {
  const selected = new Set(envIds), current = new Map(records.filter(r => selected.has(r.envId)).map(r => [key(r), r])), merged = new Map();
  let historyReadLimited = false, loadedObservations = 0, incompatibleParserRows = 0;
  const legacy = { rows: 0, unmappedRows: 0, lastObservedTokens: 0 }; let db = null;
  try {
    if (persist) { fs.mkdirSync(path.dirname(dbPath), { recursive: true }); db = new DatabaseSync(dbPath); db.exec('PRAGMA busy_timeout=1000'); db.exec(schema); db.exec('BEGIN IMMEDIATE'); }
    else if (fs.existsSync(dbPath)) { db = new DatabaseSync(dbPath, { readOnly: true }); db.exec('PRAGMA query_only=ON; BEGIN'); }
    const exists = table => Boolean(db?.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table));
    // Legacy MAX/delta balances have no identity. Preserve their tables as evidence, exclude their balances.
    for (const table of ['ledger', 'ledger_v2', 'tool_model_ledger']) {
      if (!exists(table)) continue;
      for (const row of db.prepare(`SELECT * FROM ${table}`).iterate()) {
        if (!selected.has(row.env_id)) { if (!/^(host|wsl):[a-f0-9]{24}$/.test(row.env_id || '')) legacy.unmappedRows++; continue; } legacy.rows++;
        if (table === 'ledger_v2') for (const name of ['uncached_input_tokens', 'cache_read_tokens', 'cache_write_tokens', 'output_tokens', 'unsplit_tokens']) {
          const n = row[`last_${name}`]; if (typeof n === 'number' && Number.isFinite(n) && n >= 0) legacy.lastObservedTokens += n;
        }
      }
    }
    if (persist) {
      const previous = db.prepare('SELECT CASE WHEN length(observations)<=16777216 THEN observations END AS observations FROM history_sources_v3 WHERE tool_id=? AND env_id=? AND source_key=? AND parser_version=?');
      const upsert = db.prepare(`INSERT INTO history_sources_v3 VALUES(?,?,?,?,?,?,?) ON CONFLICT(tool_id,env_id,source_key) DO UPDATE SET parser_version=excluded.parser_version,metadata=excluded.metadata,observations=excluded.observations,updated_at=excluded.updated_at`);
      for (const r of current.values()) for (const s of r.historySources || []) {
        if (!s.complete || !/^[a-f0-9]{64}$/.test(s.sourceKey)) continue;
        const old = previous.get(r.toolId, r.envId, s.sourceKey, parserVersionFor(r.toolId));
        if (old && !old.observations) throw new Error('history-source-size-limit');
        const source = mergeSource(old ? JSON.parse(old.observations) : null, s);
        if (source.observations.length > 100000) throw new Error('history-source-observation-limit');
        upsert.run(r.toolId, r.envId, s.sourceKey, parserVersionFor(r.toolId), JSON.stringify(metadata(r)), JSON.stringify(source), new Date().toISOString());
      }
    }
    if (exists('history_sources_v3')) for (const envId of selected) {
      // Incompatible observations remain excluded and visible as a coverage gap until this source is freshly read.
      incompatibleParserRows += db.prepare(`SELECT COUNT(*) AS n FROM history_sources_v3 WHERE env_id=? AND parser_version<>(${parserVersionSql})`).get(envId).n;
      for (const row of db.prepare(`SELECT metadata, source_key, CASE WHEN length(observations)<=16777216 THEN observations END AS observations FROM history_sources_v3 WHERE env_id=? AND parser_version=(${parserVersionSql}) LIMIT 100001`).iterate(envId)) {
        const meta = JSON.parse(row.metadata), k = key(meta);
        let entry = merged.get(k); if (!entry) { entry = { meta, sources: new Map() }; merged.set(k, entry); }
        if (!row.observations) { historyReadLimited = true; continue; }
        const source = JSON.parse(row.observations);
        if (loadedObservations + source.observations.length > 100000) { historyReadLimited = true; continue; }
        loadedObservations += source.observations.length; entry.sources.set(row.source_key, source);
      }
    }
    if (db) db.exec('COMMIT');
    for (const [k, r] of current) {
      let entry = merged.get(k); if (!entry) { entry = { meta: metadata(r), sources: new Map() }; merged.set(k, entry); }
      entry.meta = metadata(r);
      for (const s of r.historySources || []) {
        const old = entry.sources.get(s.sourceKey);
        entry.sources.set(s.sourceKey, mergeSource(old, s));
      }
    }
    let retainedSources = 0, transientObservations = 0, ledgerRows = 0; const out = [];
    for (const [k, entry] of merged) {
      const r = current.get(k);
      if (r && !Array.isArray(r.historySources)) { out.push({ ...r, historyCoverage: { status: 'current-only', transientObservations: 1 } }); transientObservations++; continue; }
      const acc = createToolAccumulator(entry.meta); acc.markInstalled(r?.notes || 'Previously observed sources; source absent in current scan');
      const present = new Set((r?.historySources || []).map(s => s.sourceKey)); let retained = 0;
      for (const [sourceKey, source] of entry.sources) {
        ledgerRows++; if (!present.has(sourceKey)) retained++;
        for (const usage of sourceUsage(source, acc.warn)) acc.addUsage(usage);
      }
      const transient = r?.historyTransient || [];
      for (const usage of transient) acc.addUsage(usage);
      for (const warning of r?.sourceWarnings || []) acc.warn(warning, r?.sourceWarningCounts?.[warning] || 1);
      retainedSources += retained; transientObservations += transient.length;
      if (historyReadLimited) acc.warn('history-read-limit');
      const record = acc.finalize(); delete record.historySources; delete record.historyTransient;
      if (['sqlite-readonly', 'wsl-native-sqlite'].includes(entry.meta.sourceType)) record.sourceType = entry.meta.sourceType;
      record.historyCoverage = { status: transient.length || historyReadLimited || (r?.historyCoverage?.incompleteSources || 0) ? 'partial' : 'identified-sources', identifiableSources: entry.sources.size, retainedSources: retained, transientObservations: transient.length, incompleteSources: r?.historyCoverage?.incompleteSources || 0 };
      record.invalidValueCount += r?.invalidValueCount || 0; out.push(record);
    }
    return { records: out, ledgerRows, coverage: { scope: 'observed-identifiable-sources', completeLifetime: false, status: incompatibleParserRows || historyReadLimited || transientObservations || legacy.rows || legacy.unmappedRows ? 'partial' : 'identified-sources', retainedSources, transientObservations, historyReadLimited, incompatibleParserRows, legacyUnverifiedRows: legacy.rows + legacy.unmappedRows, legacyUnmappedRows: legacy.unmappedRows, legacyLastObservedTokens: legacy.lastObservedTokens, legacyBalancesIncluded: false }, historyTotals: { retainedSources }, dbPath: null };
  } catch (err) { try { db?.exec('ROLLBACK'); } catch {} throw err; }
  finally { db?.close(); }
}
export function persistToolSnapshots(records, options = {}) { return reconcileToolHistory(records, options); }
