/** Versioned price observations, not invoices. Missing rates are never zero rates. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const EMBEDDED_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'default-prices.json');
export const DEFAULT_PRICE_FEED_URL = 'https://kestreldevtools.site/api/model-prices.json';
export const PRICING_SCHEMA_VERSION = 2;
export const PRICE_FEED_SCHEMA_UNSUPPORTED = 'PRICE_FEED_SCHEMA_UNSUPPORTED';
const MAX_CATALOG_BYTES = 2 * 1024 * 1024;
const RATE_KEYS = ['inputPer1M', 'cacheReadPer1M', 'cacheWritePer1M', 'outputPer1M'];
const TOKEN_KEYS = ['uncachedInputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'outputTokens', 'unsplitTokens'];
const STATUSES = ['verified', 'assumption', 'unknown'];
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const finiteRate = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= Number.MAX_SAFE_INTEGER;
const own = (obj, key) => Object.hasOwn(obj, key);
const validId = (v) => typeof v === 'string' && /^[a-z0-9][a-z0-9._/-]{0,119}$/.test(v) && !v.includes('..');
const safeText = (v) => typeof v === 'string' && v.length > 0 && v.length <= 600 && !/[\x00-\x1f@\\<>]/.test(v);
const validDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
function publicUrl(v) {
  try {
    const u = new URL(v);
    return typeof v === 'string' && v.length <= 500 && u.protocol === 'https:' && !u.username && !u.password && !u.search && !u.hash;
  } catch { return false; }
}

export function getRadarHomeDir() {
  return process.env.AGENT_RADAR_HOME ? path.resolve(process.env.AGENT_RADAR_HOME) : path.join(os.homedir(), '.agent-radar');
}
export function getCachedPricesPath() { return path.join(getRadarHomeDir(), 'model-prices.json'); }

/** Schema 1 cannot be safely migrated: currency, provenance and units were implicit.
 * It is ignored read-only; a successful explicit sync installs schema 2 atomically. */
export function validateCatalog(cat) {
  if (!isObject(cat)) return 'not an object';
  if (cat.schemaVersion !== PRICING_SCHEMA_VERSION) return 'unsupported schemaVersion';
  if (!Number.isSafeInteger(cat.revision) || cat.revision < 1) return 'bad revision';
  if (!validDate(cat.updatedAt)) return 'bad updatedAt';
  if (cat.source !== undefined && !publicUrl(cat.source)) return 'bad source';
  if (!finiteRate(cat.usdToCny) || cat.usdToCny <= 0 || 1 / cat.usdToCny > Number.MAX_SAFE_INTEGER) return 'bad usdToCny';
  if (!isObject(cat.fx) || !['assumption', 'verified'].includes(cat.fx.status) || !validDate(cat.fx.asOf) || !safeText(cat.fx.note)) return 'bad fx metadata';
  if (!isObject(cat.llmModels) || !Object.keys(cat.llmModels).length) return 'missing llmModels';
  const ids = new Set();
  for (const [group, unit] of [['llmModels', 'million_tokens'], ['mediaModels', 'video_second'], ['aigcCredits', 'credit']]) {
    if (cat[group] === undefined && group !== 'llmModels') continue;
    if (!isObject(cat[group])) return `bad ${group}`;
    for (const [id, m] of Object.entries(cat[group])) {
      if (!validId(id) || ids.has(id) || !isObject(m) || m.id !== id) return 'bad or duplicate entry id';
      ids.add(id);
      if (!safeText(m.label) || !safeText(m.provider) || !['cn', 'global', 'unknown'].includes(m.region)) return 'bad entry metadata';
      if (!STATUSES.includes(m.pricingStatus) || m.billingUnit !== unit) return 'bad pricing status or unit';
      if (!['USD', 'CNY', null].includes(m.nativeCurrency)) return 'bad nativeCurrency';
      if (!Array.isArray(m.assumptions) || m.assumptions.length > 12 || !m.assumptions.every(safeText)) return 'bad assumptions';
      if (m.priceSource !== undefined && !publicUrl(m.priceSource)) return 'bad priceSource';
      if (m.verifiedAt !== undefined && !validDate(m.verifiedAt)) return 'bad verifiedAt';
      if (m.effectiveFrom !== undefined && !validDate(m.effectiveFrom)) return 'bad effectiveFrom';
      if (m.effectiveThrough !== undefined && (!validDate(m.effectiveThrough) || m.effectiveThrough < (m.effectiveFrom || ''))) return 'bad effectiveThrough';
      if (own(m, 'nextRates')) {
        const next = m.nextRates;
        if (unit !== 'million_tokens' || m.pricingStatus === 'unknown' || !m.effectiveThrough || !isObject(next)
          || !validDate(next.effectiveFrom) || next.effectiveFrom <= m.effectiveThrough
          || (next.effectiveThrough !== undefined && (!validDate(next.effectiveThrough) || next.effectiveThrough < next.effectiveFrom))
          || Object.keys(next).some((key) => key !== 'effectiveFrom' && key !== 'effectiveThrough' && !RATE_KEYS.includes(key))
          || !finiteRate(next.inputPer1M) || !finiteRate(next.outputPer1M)
          || RATE_KEYS.some((key) => own(next, key) && !finiteRate(next[key]))) return 'bad next rates';
      }
      const keys = [...RATE_KEYS, 'creditUnitUsd', 'creditUnitCny', 'creditUnitNative'];
      for (const key of keys) if (own(m, key) && !finiteRate(m[key])) return `bad ${key}`;
      const rates = keys.filter((k) => own(m, k));
      if (m.pricingStatus === 'unknown' && rates.length) return 'unknown entry contains rates';
      if (m.pricingStatus !== 'unknown') {
        if (!m.nativeCurrency || !m.priceSource || !m.verifiedAt || !m.assumptions.length) return 'missing price evidence';
        if (unit === 'million_tokens' && (!finiteRate(m.inputPer1M) || !finiteRate(m.outputPer1M))) return 'missing token rates';
        if (unit === 'credit' && !finiteRate(m.creditUnitNative)) return 'missing native credit rate';
      }
      if (unit !== 'million_tokens' && RATE_KEYS.some((k) => own(m, k))) return 'token rate on non-token entry';
      if (unit !== 'credit' && keys.slice(4).some((k) => own(m, k))) return 'credit rate on non-credit entry';
      // No duplicated currency values that can disagree: convert the native rate once.
      if (own(m, 'creditUnitUsd') || own(m, 'creditUnitCny')) return 'legacy credit currency fields';
      if (m.subtypes !== undefined) {
        if (!isObject(m.subtypes) || !Object.entries(m.subtypes).every(([k, v]) => validId(k) && finiteRate(v))) return 'bad credit subtypes';
      }
      if (m.aliases !== undefined && (!Array.isArray(m.aliases) || m.aliases.length > 30 || !m.aliases.every(validId))) return 'bad aliases';
    }
  }
  const aliases = new Set(ids);
  for (const group of ['llmModels', 'mediaModels', 'aigcCredits']) {
    for (const m of Object.values(cat[group] || {})) {
      for (const alias of m.aliases || []) {
        if (aliases.has(alias)) return 'ambiguous alias';
        aliases.add(alias);
      }
    }
  }
  return null;
}

function embeddedCatalog() {
  const cat = JSON.parse(fs.readFileSync(EMBEDDED_PATH, 'utf8'));
  if (validateCatalog(cat)) throw new Error('Invalid embedded pricing catalog');
  return cat;
}

const publicPlaceholders = new Set([
  'unknown', 'workbuddy-default', 'cline-scheduled', 'gemini-unknown',
  'cursor-composer', 'doubao-work-desktop', 'trae-ai-agent', 'modelroute',
  'seedance-2.5', 'seedance-2.0', 'seedream-5.0', 'seedream-v5', 'seedream-4.0', 'dreamina-other',
]);
let publicModelIndex;

/** Preserve only model labels explicitly present in the shipped release. */
export function publicModelId(rawModel) {
  if (typeof rawModel !== 'string' || rawModel.length > 160) return 'unknown';
  const norm = rawModel.trim().toLowerCase();
  return knownPublicModels().has(norm) || publicPlaceholders.has(norm) ? norm : 'unknown';
}

function knownPublicModels() {
  if (publicModelIndex) return publicModelIndex;
  const catalog = embeddedCatalog();
  publicModelIndex = new Map();
  for (const entry of [...Object.values(catalog.llmModels), ...Object.values(catalog.mediaModels ?? {})]) {
    const { id, label, provider, billingUnit } = entry;
    publicModelIndex.set(id, Object.freeze({ id, label, provider, billingUnit, matchKind: 'exact' }));
    for (const alias of entry.aliases ?? []) {
      publicModelIndex.set(alias, Object.freeze({ id, label, provider, billingUnit, matchKind: 'alias' }));
    }
  }
  return publicModelIndex;
}

export function publicModelMetadata(rawModel) {
  return knownPublicModels().get(publicModelId(rawModel)) ?? null;
}

function fingerprint(value) {
  const stable = (v) => Array.isArray(v) ? v.map(stable) : isObject(v)
    ? Object.fromEntries(Object.keys(v).filter((k) => k !== '_sourceType').sort().map((k) => [k, stable(v[k])])) : v;
  return crypto.createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');
}
function isAtLeast(candidate, floor) {
  if (candidate.updatedAt < floor.updatedAt || candidate.revision < floor.revision) return false;
  return candidate.revision > floor.revision || fingerprint(candidate) === fingerprint(floor);
}
function readCachedCatalog(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_CATALOG_BYTES) throw new Error('Price cache unavailable');
    const bytes = Buffer.alloc(stat.size + 1);
    let used = 0;
    while (used < bytes.length) {
      const read = fs.readSync(fd, bytes, used, bytes.length - used, null);
      if (!read) break;
      used += read;
    }
    if (used !== stat.size) throw new Error('Price cache changed while reading');
    return JSON.parse(bytes.subarray(0, used).toString('utf8'));
  } finally { fs.closeSync(fd); }
}

async function readPriceFeed(response) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Pricing feed returned no body');
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_CATALOG_BYTES) {
        await reader.cancel();
        throw new Error('Pricing feed exceeds the size limit');
      }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks, size).toString('utf8'));
  } finally { reader.releaseLock(); }
}

export function loadPricingCatalog() {
  const embedded = embeddedCatalog();
  try {
    const cached = readCachedCatalog(getCachedPricesPath());
    if (!validateCatalog(cached) && isAtLeast(cached, embedded)) return { ...cached, _sourceType: 'cached-live' };
  } catch { /* Missing, legacy or damaged cache: use the verified release without rewriting it. */ }
  return { ...embedded, _sourceType: 'embedded' };
}

export async function syncPricingCatalog(url = process.env.AGENT_RADAR_PRICE_URL || DEFAULT_PRICE_FEED_URL) {
  if (!publicUrl(url)) throw new Error('Invalid HTTPS pricing feed URL');
  const res = await fetch(url, { headers: { 'User-Agent': 'agent-usage-radar/1.0.1' }, redirect: 'error', signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error('Price feed request failed');
  let body;
  try { body = await readPriceFeed(res); } catch { throw new Error('Invalid pricing feed JSON; keeping last valid catalog'); }
  const problem = validateCatalog(body);
  if (problem) {
    const error = new Error(`Rejected price feed (${problem}); keeping last valid catalog`);
    if (problem === 'unsupported schemaVersion') error.code = PRICE_FEED_SCHEMA_UNSUPPORTED;
    throw error;
  }
  const cachedPath = getCachedPricesPath();
  const result = { updatedAt: body.updatedAt, revision: body.revision, modelCount: Object.keys(body.llmModels).length };
  fs.mkdirSync(path.dirname(cachedPath), { recursive: true });
  // This database only holds the OS-backed transaction lock. SQLite releases it
  // when a writer exits, including between the revision check and atomic rename.
  const lock = new DatabaseSync(path.join(path.dirname(cachedPath), 'model-prices-lock.sqlite'));
  const tmp = `${cachedPath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  try {
    lock.exec('PRAGMA busy_timeout=1500; BEGIN IMMEDIATE');
    const current = loadPricingCatalog();
    if (!isAtLeast(body, current)) throw new Error('Rejected stale or conflicting price revision; keeping last valid catalog');
    if (fingerprint(body) === fingerprint(current)) return { ...result, unchanged: true };
    let fd;
    try {
      fd = fs.openSync(tmp, 'wx', 0o600);
      fs.writeFileSync(fd, JSON.stringify(body, null, 2) + '\n', 'utf8');
      fs.fsyncSync(fd);
    } finally { if (fd !== undefined) fs.closeSync(fd); }
    fs.renameSync(tmp, cachedPath);
    return result;
  } finally {
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); }
    finally { lock.close(); }
  }
}

const VENDOR_RULES = [
  [/claude|anthropic|sonnet|opus|haiku|fable/i, 'Anthropic'],
  [/gpt-|o1-|o3-|o4-|codex-/i, 'OpenAI'], [/gemini-/i, 'Google'],
  [/qwen|tongyi|lingma/i, '阿里 Qwen'], [/glm-|zhipu|chatglm/i, '智谱 GLM'],
  [/deepseek/i, 'DeepSeek'], [/doubao|ark-code|seedance|seedream|bytedance|trae/i, '字节豆包 / 火山方舟'],
  [/minimax|hailuo|abab/i, 'MiniMax'], [/kimi|moonshot/i, '月之暗面 Kimi'], [/grok/i, 'xAI'],
];
export function inferVendorFromModel(rawModel, hintProvider = '') {
  const s = `${rawModel || ''} ${hintProvider || ''}`;
  for (const [re, name] of VENDOR_RULES) if (re.test(s)) return name;
  if (/qclaw|tencent|workbuddy|codebuddy/i.test(s)) return 'Tencent / Router';
  return 'Other / Router';
}

/** Only case/whitespace normalization and catalog-declared aliases; never strip
 * snapshots, namespaces, punctuation, variant suffixes or a service tier. */
export function matchModelPricing(rawModel, catalog) {
  const norm = typeof rawModel === 'string' ? rawModel.trim().toLowerCase() : 'unknown';
  for (const group of ['llmModels', 'mediaModels']) {
    const models = catalog?.[group] || {};
    if (norm !== 'unknown' && own(models, norm)) return { entry: models[norm], kind: 'exact' };
    for (const entry of Object.values(models)) if (norm !== 'unknown' && entry.aliases?.includes(norm)) return { entry, kind: 'alias' };
  }
  return { kind: 'fallback', entry: { id: 'unknown', label: 'Unknown model', region: 'unknown', provider: inferVendorFromModel(rawModel), pricingStatus: 'unknown', nativeCurrency: null, billingUnit: 'unknown', assumptions: [] } };
}
export function resolveModelPricing(rawModel, catalog) { return matchModelPricing(rawModel, catalog).entry; }

const coverage = (priced, unpriced, invalid = false) => invalid ? (priced > 0 ? 'partial' : 'none') : unpriced > 0 ? (priced > 0 ? 'partial' : 'none') : 'full';
const usdFactor = (entry, cat) => entry.nativeCurrency === 'USD' ? 1 : entry.nativeCurrency === 'CNY' && finiteRate(cat?.usdToCny) && cat.usdToCny > 0 ? 1 / cat.usdToCny : null;

/** Numeric cost fields are covered subtotals for API compatibility. coverage and
 * unpricedTokens MUST accompany them in a report; zero never implies free usage. */
function appliesOn(entry, asOf) {
  if (!entry.effectiveFrom && !entry.effectiveThrough) return true;
  return validDate(asOf) && (!entry.effectiveFrom || asOf >= entry.effectiveFrom) && (!entry.effectiveThrough || asOf <= entry.effectiveThrough);
}
export function estimateTokenCost(rawModel, usage = {}, catalog, asOf = catalog?.updatedAt) {
  const { entry: pricing, kind } = matchModelPricing(rawModel, catalog);
  const factor = usdFactor(pricing, catalog);
  const rates = pricing.nextRates && asOf >= pricing.nextRates.effectiveFrom ? pricing.nextRates : pricing;
  const eligible = pricing.billingUnit === 'million_tokens' && ['verified', 'assumption'].includes(pricing.pricingStatus) && factor !== null && appliesOn(rates, asOf);
  let actualUsd = 0, baseline = 0, pricedTokens = 0, unpricedTokens = 0, pricedCache = 0, unpricedCache = 0;
  let invalidUsage = false;
  const unpricedComponents = [];
  const cacheDeltas = [];
  for (let i = 0; i < TOKEN_KEYS.length; i++) {
    const key = TOKEN_KEYS[i];
    const count = usage?.[key] === undefined ? 0 : usage[key];
    if (!finiteRate(count) || !Number.isSafeInteger(count)) { invalidUsage = true; unpricedComponents.push(key); continue; }
    if (!count) continue;
    const rate = i < RATE_KEYS.length ? rates[RATE_KEYS[i]] : undefined;
    const amount = eligible && finiteRate(rate) ? count / 1e6 * rate * factor : NaN;
    if (!Number.isFinite(amount) || !Number.isFinite(actualUsd + amount)) {
      unpricedTokens += count; unpricedComponents.push(key);
      if (i === 1 || i === 2) unpricedCache += count;
      continue;
    }
    actualUsd += amount;
    pricedTokens += count;
    const baselineRate = i < 3 ? rates.inputPer1M : rate;
    const base = finiteRate(baselineRate) ? count / 1e6 * baselineRate * factor : NaN;
    if (Number.isFinite(base) && Number.isFinite(baseline + base)) baseline += base;
    if (i === 1 || i === 2) {
      if (Number.isFinite(base)) { cacheDeltas.push(base - amount); pricedCache += count; }
      else unpricedCache += count;
    }
  }
  const assumptions = [...(pricing.assumptions || [])];
  if (pricing.nativeCurrency === 'CNY' && catalog?.fx?.note) assumptions.push(catalog.fx.note);
  const saved = cacheDeltas.reduce((a, b) => a + b, 0);
  return {
    matchedId: pricing.id, matchedLabel: pricing.label, provider: pricing.provider, region: pricing.region,
    matchKind: kind, isFallbackEstimate: kind === 'fallback', pricingStatus: pricing.pricingStatus,
    nativeCurrency: pricing.nativeCurrency, billingUnit: pricing.billingUnit,
    assumptions, priceIsApproximate: assumptions.length > 0 || kind === 'fallback',
    actualUsd, estimatedUsd: actualUsd, uncachedBaselineUsd: baseline,
    cacheSavedUsd: Number.isFinite(saved) ? saved : 0,
    cacheSavingsCoverage: coverage(pricedCache, unpricedCache, invalidUsage),
    coverage: coverage(pricedTokens, unpricedTokens, invalidUsage), pricedTokens, unpricedTokens, unpricedComponents, invalidUsage,
  };
}

const CREDIT_IDS = { 'dreamina-jimeng': 'dreamina_jimeng', workbuddy: 'workbuddy_credits', codebuddy: 'workbuddy_credits', 'minimax-hailuo': 'minimax_hailuo' };
export function estimateCreditCost(toolId, credits, catalog, asOf = catalog?.updatedAt) {
  const id = CREDIT_IDS[toolId] || toolId;
  const entry = own(catalog?.aigcCredits || {}, id) ? catalog.aigcCredits[id] : null;
  const validUsage = finiteRate(credits);
  const count = validUsage ? credits : 0;
  const factor = entry ? usdFactor(entry, catalog) : null;
  const eligible = entry?.billingUnit === 'credit' && ['verified', 'assumption'].includes(entry?.pricingStatus) && finiteRate(entry?.creditUnitNative) && factor !== null && appliesOn(entry, asOf);
  const amount = eligible ? count * entry.creditUnitNative * factor : NaN;
  const priced = validUsage && Number.isFinite(amount);
  const actualUsd = priced ? amount : 0;
  return {
    actualUsd, estimatedUsd: actualUsd, coverage: coverage(priced ? count : 0, priced ? 0 : count, !validUsage),
    pricedCredits: priced ? count : 0, unpricedCredits: priced ? 0 : count,
    pricingStatus: entry?.pricingStatus || 'unknown', nativeCurrency: entry?.nativeCurrency || null, billingUnit: 'credit',
    matchedId: entry?.id || 'unknown', matchKind: entry ? 'exact' : 'fallback',
    assumptions: [...(entry?.assumptions || []), ...(entry?.nativeCurrency === 'CNY' && catalog?.fx?.note ? [catalog.fx.note] : [])],
    invalidUsage: !validUsage,
  };
}
