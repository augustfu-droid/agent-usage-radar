/** Bounded source readers and a scalar-only usage accumulator. */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { sanitizeText } from '../utils/sanitize.mjs';
import { publicModelId } from '../pricing/catalog.mjs';

export const LIMITS = { jsonBytes: 16 * 1024 * 1024, lineBytes: 1024 * 1024, streamBytes: 256 * 1024 * 1024, observations: 100000, files: 20000 };
export function walkSourceFiles(root, predicate, onWarning) {
  const files = [];
  function visit(dir, depth) {
    if (depth > 20) {
      onWarning('directory-depth-limit');
      return;
    }
    let handle;
    try {
      handle = fs.opendirSync(dir);
    } catch (error) {
      if (depth > 0 || error.code !== 'ENOENT') onWarning('source-unreadable');
      return;
    }
    try {
      for (let entry = handle.readSync(); entry; entry = handle.readSync()) {
        if (files.length >= LIMITS.files) {
          onWarning('file-count-limit');
          break;
        }
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) visit(full, depth + 1);
        else if (entry.isFile() && predicate(entry.name)) files.push(full);
      }
    } catch {
      onWarning('source-unreadable');
    } finally {
      handle.closeSync();
    }
  }
  visit(root, 0);
  return files;
}

export function anonymousKey(...parts) {
  return crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}
export function toDayIso(ts) {
  if (ts === null || ts === undefined || ts === '') return null;
  const ms = typeof ts === 'number' ? (ts < 1e11 ? ts * 1000 : ts) : Date.parse(String(ts));
  const d = new Date(ms);
  return Number.isFinite(d.getTime()) && d.getUTCFullYear() >= 2020 && d.getUTCFullYear() <= 2035 ? d.toISOString().slice(0, 10) : null;
}
/** Reduce identified cumulative observations once for both scan and history replay.
 * A decreasing total starts a new counter segment. Within a segment, decreasing
 * components are a correction of classification, not additional consumption.
 * If that correction cannot be assigned to one model/day, retain the final
 * cumulative vector without inventing historical attribution.
 */
export function reduceCumulativeObservations(observations) {
  const unique = new Map();
  for (const [index, observation] of observations.entries()) unique.set(observation.observationKey ?? `unidentified:${index}`, observation);
  const ordered = [...unique.values()];
  if (ordered.every(o => Number.isFinite(o.observedAt))) ordered.sort((a, b) => a.observedAt - b.observedAt);
  const fields = ['uncachedInput', 'cacheRead', 'cacheWrite', 'output', 'reasoning'];
  const tokens = u => (u.uncachedInput || 0) + (u.cacheRead || 0) + (u.cacheWrite || 0) + (u.output || 0);
  const counter = o => Number.isSafeInteger(o.counterTotal) && o.counterTotal >= 0 ? o.counterTotal : tokens(o.usage);
  const usages = [];
  let segment = [], reclassifiedSegments = 0, attributionLimited = false;
  function flush() {
    if (!segment.length) return;
    const corrected = segment.some((o, i) => i > 0 && fields.some(field => (o.usage[field] || 0) < (segment[i - 1].usage[field] || 0)));
    if (corrected) {
      reclassifiedSegments++;
      const last = segment.at(-1).usage;
      const models = new Set(segment.map(o => o.usage.model));
      const days = new Set(segment.map(o => o.usage.day ?? null));
      const limited = models.size !== 1 || days.size !== 1 || days.has(null);
      attributionLimited ||= limited;
      usages.push({ ...last, model: models.size === 1 ? last.model : 'unknown', day: limited ? null : last.day,
        sessions: 0, calls: segment.reduce((n, o, i) => n + (tokens(o.usage) > 0 && (i === 0 || counter(o) > counter(segment[i - 1])) ? 1 : 0), 0) });
    } else {
      let previous = null;
      for (const observation of segment) {
        const u = observation.usage, delta = { ...u, sessions: 0, calls: 0 };
        for (const field of fields) delta[field] = (u[field] || 0) - (previous?.usage[field] || 0);
        if (tokens(delta) > 0) delta.calls = 1;
        if (tokens(delta) > 0 || delta.reasoning > 0) usages.push(delta);
        previous = observation;
      }
    }
    segment = [];
  }
  for (const observation of ordered) {
    if (segment.length && counter(observation) < counter(segment.at(-1))) flush();
    segment.push(observation);
  }
  flush();
  if (!usages.length && ordered.length) usages.push({ ...ordered.at(-1).usage, calls: 0, sessions: 0 });
  if (usages.length) usages[0].sessions = 1;
  return { observations: ordered, usages, reclassifiedSegments, attributionLimited };
}

const FIELDS = { sessions: 'sessionsCount', calls: 'callsCount', tasks: 'tasksCount', uncachedInput: 'uncachedInputTokens', cacheRead: 'cacheReadTokens', cacheWrite: 'cacheWriteTokens', output: 'outputTokens', reasoning: 'reasoningTokens', unsplit: 'unsplitTokens', credits: 'creditsUsed' };
const EST = { uncachedInput: 'estUncachedInputTokens', cacheRead: 'estCacheReadTokens', cacheWrite: 'estCacheWriteTokens', output: 'estOutputTokens', unsplit: 'estUnsplitTokens' };
function bucket(extra = {}) {
  return { ...extra, ...Object.fromEntries([...Object.values(FIELDS), ...Object.values(EST), 'directUsdCost', 'directCostCount', 'unknownCostCount', 'unknownCreditCount', 'estCredits', 'unmeasuredCallCount'].map(k => [k, 0])) };
}
function tally(b, u) {
  for (const [from, to] of Object.entries(FIELDS)) b[to] += u[from];
  if (u.usdCost !== null) { b.directUsdCost += u.usdCost; b.directCostCount++; }
  else {
    if (u.uncachedInput + u.cacheRead + u.cacheWrite + u.output + u.unsplit > 0) b.unknownCostCount++;
    for (const [from, to] of Object.entries(EST)) b[to] += u[from];
    b.estCredits += u.credits;
  }
  if (u.creditsUnknown) b.unknownCreditCount++;
  if ((u.calls || u.tasks) && !u.credits && u.usdCost === null && !(u.uncachedInput + u.cacheRead + u.cacheWrite + u.output + u.unsplit) && !u.creditsKnown) b.unmeasuredCallCount += Math.max(u.calls, u.tasks);
}

export function createToolAccumulator({ toolId, toolName, category, envId = 'host', precision = 'exact_tokens', creditUnitLabel = '', notes = '' }) {
  let installed = false, invalidValueCount = 0, observationCount = 0;
  const incompleteKeys = new Set();
  const sources = new Map(), transient = [], warnings = new Set(), warningCounts = {};
  const warn = (code, count = 1) => {
    code = /^[a-z0-9-]{1,80}$/.test(code) ? code : 'source-unreadable';
    warnings.add(code); warningCounts[code] = (warningCounts[code] || 0) + (Number.isFinite(count) ? count : 1);
    if (['sqlite-source-unreadable', 'sqlite-row-limit', 'observation-limit'].includes(code)) for (const source of sources.values()) source.complete = false;
  };
  const safeNum = (v, integer = true) => {
    if (v === undefined || v === null) return 0;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > Number.MAX_SAFE_INTEGER || (integer && !Number.isSafeInteger(v))) { invalidValueCount++; return 0; }
    return v;
  };
  const sourceKeyFor = id => anonymousKey(toolId, envId, String(id));
  function addUsage(input = {}) {
    installed = true;
    if (observationCount >= LIMITS.observations) { warn('observation-limit'); return; }
    const invalidBefore = invalidValueCount;
    const u = { model: publicModelId(input.model), day: toDayIso(input.day), usdCost: null, creditsUnknown: input.creditsUnknown === true, creditsKnown: input.creditsKnown === true };
    for (const name of Object.keys(FIELDS)) u[name] = safeNum(input[name], name !== 'credits');
    if (input.usdCost !== undefined && input.usdCost !== null) {
      if (typeof input.usdCost === 'number' && Number.isFinite(input.usdCost) && input.usdCost >= 0 && input.usdCost <= Number.MAX_SAFE_INTEGER) u.usdCost = input.usdCost;
      else invalidValueCount++;
    }
    if (input.sourceId !== undefined && input.sourceId !== null && input.sourceId !== '') {
      const key = sourceKeyFor(input.sourceId);
      let source = sources.get(key);
      if (!source) { source = { sourceKey: key, complete: !incompleteKeys.has(key), quality: input.sourceQuality || 'detail', observations: new Map() }; sources.set(key, source); }
      if (invalidValueCount > invalidBefore) source.complete = false;
      // Explicit observation identity allows in-scan correction/deduplication; source snapshots replace atomically.
      const observationKey = anonymousKey(String(input.observationId ?? 'total'));
      if (!source.observations.has(observationKey)) observationCount++;
      source.observations.set(observationKey, u);
    } else { transient.push(u); observationCount++; }
  }
  function markInstalled(extra = '') { installed = true; if (extra) notes = notes ? `${notes}; ${extra}` : extra; }
  function markSourceIncomplete(sourceId) {
    const key = sourceKeyFor(sourceId); incompleteKeys.add(key);
    const source = sources.get(key);
    if (source) source.complete = false;
  }
  function finalize() {
    const models = new Map(), days = new Map(), totals = bucket();
    const historySources = [...sources.values()].map(s => ({ sourceKey: s.sourceKey, complete: s.complete, quality: s.quality, observations: [...s.observations].map(([observationKey, usage]) => ({ observationKey, usage })) }));
    const sourceByUsage = new Map(historySources.flatMap(source => source.observations.map(o => [o.usage, source])));
    for (const u of [...historySources.flatMap(s => s.observations.map(o => o.usage)), ...transient]) {
      const nextTokenTotal = totals.uncachedInputTokens + totals.cacheReadTokens + totals.cacheWriteTokens + totals.outputTokens + totals.unsplitTokens + u.uncachedInput + u.cacheRead + u.cacheWrite + u.output + u.unsplit;
      const overflow = !Number.isSafeInteger(nextTokenTotal) || Object.entries(FIELDS).some(([from, to]) => totals[to] + u[from] > Number.MAX_SAFE_INTEGER) || totals.directUsdCost + (u.usdCost ?? 0) > Number.MAX_SAFE_INTEGER;
      if (overflow) {
        invalidValueCount++; warn('numeric-total-limit');
        const source = sourceByUsage.get(u); if (source) source.complete = false;
        continue;
      }
      let m = models.get(u.model); if (!m) { m = bucket({ rawModel: u.model }); models.set(u.model, m); }
      tally(m, u); tally(totals, u);
      if (u.day) {
        let d = days.get(u.day); if (!d) { d = bucket({ day: u.day, models: new Map() }); days.set(u.day, d); }
        tally(d, u);
        let dm = d.models.get(u.model); if (!dm) { dm = bucket({ rawModel: u.model }); d.models.set(u.model, dm); }
        tally(dm, u);
      }
    }
    if (invalidValueCount) warnings.add('invalid-numeric-values');
    const totalTokens = totals.uncachedInputTokens + totals.cacheReadTokens + totals.cacheWriteTokens + totals.outputTokens + totals.unsplitTokens;
    return { toolId, toolName, category, envId, precision, creditUnitLabel, installed, ...totals, totalTokens, invalidValueCount,
      models: [...models.values()], days: [...days.values()].map(d => ({ ...d, models: [...d.models.values()] })),
      notes: sanitizeText(notes), sourceWarnings: [...warnings], sourceWarningCounts: warningCounts, historySources, historyTransient: transient,
      historyCoverage: { identifiableSources: historySources.length, transientObservations: transient.length, incompleteSources: historySources.filter(s => !s.complete).length, status: transient.length || warnings.size || historySources.some(s => !s.complete) ? 'partial' : 'identified-sources' } };
  }
  return { addUsage, markInstalled, markSourceIncomplete, warn, finalize };
}

/** Bound both allocation and reading, including a file growing during the scan. */
export function readJsonBounded(filePath, { onWarning = () => {}, maxBytes = LIMITS.jsonBytes } = {}) {
  const fd = fs.openSync(filePath, 'r');
  try {
    if (fs.fstatSync(fd).size > maxBytes) { onWarning('json-size-limit'); return null; }
    const data = Buffer.alloc(maxBytes + 1); let length = 0;
    while (length <= maxBytes) { const n = fs.readSync(fd, data, length, data.length - length, null); if (!n) break; length += n; }
    if (length > maxBytes) { onWarning('json-size-limit'); return null; }
    try { return JSON.parse(data.subarray(0, length).toString('utf8').replace(/^\uFEFF/, '')); }
    catch { onWarning('json-malformed'); return null; }
  } finally { fs.closeSync(fd); }
}

/** Optional oversized-object recovery is opt-in per adapter; ordinary readers keep the 1 MiB cap.
 * A recovery callback may return a small projected object, 'ignore' after structural verification,
 * or null for an unknown object. Only a complete, valid JSON object reaches that callback.
 */
export async function streamJsonl(filePath, onObject, {
  onWarning = () => {}, maxLineBytes = LIMITS.lineBytes, maxBytes = LIMITS.streamBytes,
  maxRecoveryLineBytes = maxLineBytes, recoverLargeObject,
} = {}) {
  const stats = { malformedLines: 0, oversizedLines: 0, ignoredLargeLines: 0, recoveredLargeLines: 0, objects: 0, limited: false, complete: true };
  const recoveryEnabled = typeof recoverLargeObject === 'function';
  const allocationLimit = recoveryEnabled ? Math.max(maxLineBytes, Math.min(maxRecoveryLineBytes, LIMITS.jsonBytes)) : maxLineBytes;
  let pending = [], pendingBytes = 0, dropping = false, bytes = 0;
  const emit = () => {
    if (!pendingBytes) return;
    if (stats.objects >= LIMITS.observations) { stats.limited = true; return; }
    const large = pendingBytes > maxLineBytes;
    let obj;
    try {
      const buffer = Buffer.concat(pending, pendingBytes);
      const clean = (large ? new TextDecoder('utf-8', { fatal: true }).decode(buffer) : buffer.toString('utf8')).replace(/^\uFEFF/, '').trim();
      if (!clean) return;
      obj = JSON.parse(clean);
    } catch {
      stats.malformedLines++; if (large) stats.oversizedLines++; return;
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) { stats.malformedLines++; return; }
    if (large) {
      const recovered = recoverLargeObject(obj);
      if (recovered === 'ignore') { stats.ignoredLargeLines++; stats.objects++; return; }
      if (!recovered || typeof recovered !== 'object' || Array.isArray(recovered)) { stats.oversizedLines++; return; }
      obj = recovered; stats.recoveredLargeLines++;
    }
    onObject(obj); stats.objects++;
  };
  try {
    for await (const chunk of fs.createReadStream(filePath, { highWaterMark: 64 * 1024 })) {
      bytes += chunk.length;
      if (bytes > maxBytes || stats.objects >= LIMITS.observations) { stats.limited = true; break; }
      let start = 0;
      for (let i = 0; i <= chunk.length; i++) {
        if (i !== chunk.length && chunk[i] !== 10) continue;
        const part = chunk.subarray(start, i); start = i + 1;
        if (!dropping && part.length) {
          if (pendingBytes + part.length > allocationLimit) { stats.oversizedLines++; pending = []; pendingBytes = 0; dropping = true; }
          else { pending.push(part); pendingBytes += part.length; }
        }
        if (i < chunk.length) {
          if (!dropping) emit();
          pending = []; pendingBytes = 0; dropping = false;
          if (stats.limited) break;
        }
      }
      if (stats.limited) break;
    }
    if (pendingBytes && !dropping && !stats.limited) emit();
  } catch { onWarning('jsonl-unreadable'); stats.complete = false; }
  if (stats.malformedLines) onWarning('jsonl-malformed', stats.malformedLines);
  if (stats.oversizedLines) onWarning('jsonl-line-limit', stats.oversizedLines);
  if (stats.limited) onWarning('jsonl-size-limit');
  stats.complete = stats.complete && !stats.malformedLines && !stats.oversizedLines && !stats.limited;
  return stats;
}
