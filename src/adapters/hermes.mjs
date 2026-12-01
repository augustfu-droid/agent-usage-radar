/**
 * Nous Hermes Agent Adapter (Host + WSL Distros).
 * Reads ~/.hermes/state.db safely via a consistent read-only SQLite transaction.
 *
 * CRITICAL DEDUP & RESIDUAL RECOVERY (per CODEX_SCHEMA_NOTES):
 * - Query `session_model_usage` first (covering per-model attribution).
 * - Then query `sessions` and compare per-session sums against `sessions` totals:
 *   - For orphan sessions not in `session_model_usage`, count full `sessions` row (`sessions: 1`).
 *   - For pre-migration sessions where `sessions` totals exceed `sum(session_model_usage)`
 *     (due to earlier unattributed turns), attribute ONLY the positive delta `max(0, sess - sumSmu)`
 *     to `sessions.model` with `sessions: 0`. Zero double-counting and zero lost tokens!
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { createToolAccumulator } from './_base.mjs';
import { withSafeSqlite, tableExists, boundedRows } from '../utils/sqlite-safe.mjs';

const anonymousIdentity = value => value == null ? null : crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');
const validRecordedCost = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER;

export const HERMES_PROJECTION = Object.freeze({
  session_model_usage: `SELECT session_id, model, billing_provider, api_call_count,
    input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
    reasoning_tokens, actual_cost_usd FROM session_model_usage`,
  sessions: `SELECT id, model, api_call_count, input_tokens, output_tokens,
    cache_read_tokens, cache_write_tokens, reasoning_tokens, actual_cost_usd FROM sessions`,
});

export function scanHermes(env, { nativeExecutor } = {}) {
  let sourceType;
  const dbPath = path.join(env.homeDir, '.hermes', 'state.db');
  const acc = createToolAccumulator({
    toolId: 'hermes',
    toolName: 'Nous Hermes Agent',
    category: 'coding_agent',
    envId: env.envId,
    precision: 'exact_tokens',
  });

  if (!fs.existsSync(dbPath)) return acc.finalize();
  acc.markInstalled('Session totals have no event dates; excluded from daily usage and daily budgets');

  withSafeSqlite(dbPath, (db) => {
    const projected = db.identityFormat === 'sha256-text';
    const identity = value => projected ? value : anonymousIdentity(value);
    const hasUsageTable = tableExists(db, 'session_model_usage');
    const hasSessionsTable = tableExists(db, 'sessions');

    const smuSumBySession = new Map();

    if (hasUsageTable) {
      const rows = boundedRows(db.prepare(HERMES_PROJECTION.session_model_usage), { onWarning: acc.warn });

      for (const r of rows) {
        const sessionId = identity(r.session_id);
        const modelIdentity = projected ? r.model_identity : anonymousIdentity(r.model);
        const providerIdentity = identity(r.billing_provider);
        const isFirstForSession = !smuSumBySession.has(sessionId);
        let agg = smuSumBySession.get(sessionId);
        if (!agg) {
          agg = { calls: 0, inTok: 0, outTok: 0, cr: 0, cw: 0, rsn: 0, recordedCost: 0, costsKnown: true, rowsPerModelProvider: new Map() };
          smuSumBySession.set(sessionId, agg);
        }

        const calls = Number(r.api_call_count || 0);
        const inTok = Number(r.input_tokens || 0);
        const outTok = Number(r.output_tokens || 0);
        const cr = Number(r.cache_read_tokens || 0);
        const cw = Number(r.cache_write_tokens || 0);
        const rsn = Number(r.reasoning_tokens || 0);

        agg.calls += calls;
        agg.inTok += inTok;
        agg.outTok += outTok;
        agg.cr += cr;
        agg.cw += cw;
        agg.rsn += rsn;
        if (validRecordedCost(r.actual_cost_usd)) agg.recordedCost += r.actual_cost_usd;
        else agg.costsKnown = false;
        if (!validRecordedCost(agg.recordedCost)) agg.costsKnown = false;

        // Newer schemas split one model/provider pair by task and billing context.
        // History replaces a complete session atomically. Keep every projected row
        // (including its own cost coverage) without exporting those extra columns.
        const group = `model:${modelIdentity}:${providerIdentity}`;
        const occurrences = agg.rowsPerModelProvider.get(group) || 0;
        agg.rowsPerModelProvider.set(group, occurrences + 1);
        acc.addUsage({
          sourceId: sessionId,
          observationId: occurrences ? `${group}:${occurrences}` : group,
          model: r.model || 'unknown',
          day: null,
          sessions: isFirstForSession ? 1 : 0,
          calls,
          uncachedInput: inTok,
          cacheRead: cr,
          cacheWrite: cw,
          output: outTok,
          reasoning: rsn,
          usdCost: r.actual_cost_usd ?? null,
        });
      }
    }

    if (hasSessionsTable) {
      const allSessions = boundedRows(db.prepare(HERMES_PROJECTION.sessions), { onWarning: acc.warn });

      let residualSessions = 0;
      let unattributed = 0;
      for (const s of allSessions) {
        const sessionId = identity(s.id);
        const smu = smuSumBySession.get(sessionId);
        if (!smu) {
          acc.addUsage({
            sourceId: sessionId,
            observationId: 'residual',
            model: s.model || 'unknown',
            day: null,
            sessions: 1,
            calls: Number(s.api_call_count || 0),
            uncachedInput: Number(s.input_tokens || 0),
            cacheRead: Number(s.cache_read_tokens || 0),
            cacheWrite: Number(s.cache_write_tokens || 0),
            output: Number(s.output_tokens || 0),
            reasoning: Number(s.reasoning_tokens || 0),
            usdCost: s.actual_cost_usd ?? null,
          });
        } else {
          const rawIn = Number(s.input_tokens || 0) - smu.inTok;
          const rawCr = Number(s.cache_read_tokens || 0) - smu.cr;
          const rawCw = Number(s.cache_write_tokens || 0) - smu.cw;
          const rawOut = Number(s.output_tokens || 0) - smu.outTok;
          if (rawIn < 0 || rawCr < 0 || rawCw < 0 || rawOut < 0) {
            // Sources disagree in different directions: do not splice a vector neither table recorded.
            if (rawIn + rawCr + rawCw + rawOut !== 0) unattributed += 1;
            continue;
          }
          const dIn = rawIn;
          const dCr = rawCr;
          const dCw = rawCw;
          const dOut = rawOut;
          const dRsn = Math.max(0, Number(s.reasoning_tokens || 0) - smu.rsn);
          const dCalls = Math.max(0, Number(s.api_call_count || 0) - smu.calls);
          // Only a fully measured, consistent cost sum proves the residual cost.
          // Keep unknown costs null so missing detail cannot become a free usage record.
          const dCost = smu.costsKnown && validRecordedCost(s.actual_cost_usd) && s.actual_cost_usd >= smu.recordedCost
            ? s.actual_cost_usd - smu.recordedCost : null;
          if (dIn + dCr + dCw + dOut > 0 || dRsn > 0 || dCalls > 0 || dCost > 0) {
            residualSessions += 1;
            acc.addUsage({
              sourceId: sessionId,
              observationId: 'residual',
              model: s.model || 'unknown',
              day: null,
              sessions: 0,
              calls: dCalls,
              uncachedInput: dIn,
              cacheRead: dCr,
              cacheWrite: dCw,
              output: dOut,
              reasoning: dRsn,
              usdCost: dCost,
            });
          }
        }
      }
      if (unattributed > 0) {
        acc.markInstalled(`${unattributed} session(s) disagree between sessions and session_model_usage; left unattributed`);
      }
      if (residualSessions > 0) {
        acc.markInstalled(`recovered pre-migration deltas across ${residualSessions} session(s)`);
      }
    }
  }, { onWarning: acc.warn, env, nativeProjection: HERMES_PROJECTION, nativeExecutor, onSource: value => { sourceType = value; } });

  const result = acc.finalize();
  if (sourceType === 'wsl-native-sqlite' && result.sourceWarnings.includes('invalid-numeric-values')) {
    result.invalidValueCount += result.sourceWarningCounts['invalid-numeric-values'] || 1;
    for (const source of result.historySources) source.complete = false;
    result.historyCoverage.incompleteSources = result.historySources.length;
    result.historyCoverage.status = 'partial';
  }
  return { ...result, sourceType };
}
