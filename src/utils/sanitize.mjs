/** Public reports are projections, never serialized adapter/database objects. */
import os from 'node:os';
import { publicModelId, publicModelMetadata, inferVendorFromModel } from '../pricing/catalog.mjs';
const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function usernames(extra = []) {
  const result = new Set(extra.filter((v) => typeof v === 'string' && v.length > 1));
  try { const name = os.userInfo().username; if (name?.length > 1) result.add(name); } catch {}
  return [...result];
}
function decode(text) {
  let result = String(text ?? '');
  for (let i = 0; i < 2; i++) { try { const next = decodeURIComponent(result); if (next === result) break; result = next; } catch { break; } }
  return result;
}
const EMAIL = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const SECRET = /\b(?:sk-[A-Za-z0-9_-]{12,}|apify_api_[A-Za-z0-9_-]{10,}|gh[pousr]_[A-Za-z0-9_]{16,}|github_pat_[A-Za-z0-9_]{16,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{20,}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|(?:AR1|TG1)\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/g;
const CREDENTIAL = /\b(?:authorization|bearer|cookie|api[_ -]?key|access[_ -]?token|refresh[_ -]?token|password|secret)\b\s*(?:[:=]\s*|\s+)[^\s,;]+/gi;
const ABSOLUTE_PATH = /(?:file:\/\/[^\s<>"']*|\b[A-Za-z]:[\\/][^\s<>"']*|\\\\[^\s<>"']+|(?:^|[\s="'(])\/(?:home|Users|root|tmp|var|private|mnt|opt|etc|workspace|data)(?:\/[^\s<>"']*)?)/gi;
const IPV4 = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
const IPV6 = /\b(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}\b|(?<![0-9a-z])(?=[0-9a-f:]*::)(?:[0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4}(?![0-9a-z])/gi;
export function sanitizePath(raw, extraUsernames = []) {
  let text = decode(raw);
  text = text.replace(/(?:\\\\|\/\/)wsl(?:\.localhost|\$)[\\/]+([^\\/]+)[\\/]+home[\\/]+[^\\/\s]+/gi, (_m, distro) => `wsl://${distro}/~`);
  text = text.replace(/(?:file:\/\/\/)?(?:[A-Za-z]:)?[\\/]+(?:Users|home)[\\/]+[^\\/\s"']+/gi, '~');
  text = text.replace(ABSOLUTE_PATH, ' [REDACTED_PATH]');
  for (const name of usernames(extraUsernames)) {
    // Match standalone values/components, not arbitrary substrings in models or prose.
    text = text.replace(new RegExp(`(?<![\\p{L}\\p{N}_-])${escapeRe(name)}(?![\\p{L}\\p{N}_-])`, 'giu'), '[USER]');
  }
  return text;
}
export function redactSecrets(raw) {
  return decode(raw).replace(SECRET, '[REDACTED_SECRET]').replace(CREDENTIAL, '[REDACTED_SECRET]')
    .replace(EMAIL, '[REDACTED_EMAIL]').replace(IPV4, '[REDACTED_ADDRESS]').replace(IPV6, '[REDACTED_ADDRESS]')
    .replace(/\b(?:https?|ftp):\/\/[^\s<>"']+/gi, '[REDACTED_URL]');
}
export function sanitizeText(text, extraUsernames = []) { return redactSecrets(sanitizePath(text, extraUsernames)); }
export function safeErrorMessage(code = 'OPERATION_FAILED') {
  return ({ LICENSE_REQUIRED: 'Pro access is required.', SCAN_FAILED: 'Scan failed.',
    LICENSE_STATE_UNAVAILABLE: 'License state is unavailable.', LICENSE_TRUST_UNAVAILABLE: 'Commercial activation is not configured.',
    OPERATION_FAILED: 'Operation failed.' })[code] || 'Operation failed.';
}
/** Check values, not JSON property names or executable HTML. Messages contain no data. */
export function assertZeroPii(value, extraForbidden = []) {
  const seen = new WeakSet();
  const visit = (v) => {
    if (typeof v === 'string') {
      const text = decode(v);
      for (const re of [EMAIL, SECRET, CREDENTIAL, ABSOLUTE_PATH, IPV4, IPV6]) {
        re.lastIndex = 0; if (re.test(text)) throw new Error('Zero-PII check failed: private value detected');
      }
      // OS names can also be public product words. Identity removal belongs to
      // structured projection/sanitizeText; assertions only match explicitly
      // supplied private markers, never an implicit username across all fields.
      for (const name of extraForbidden.filter((n) => typeof n === 'string' && n.length > 1)) if (new RegExp(`(?<![\\p{L}\\p{N}_-])${escapeRe(name)}(?![\\p{L}\\p{N}_-])`, 'iu').test(text)) {
        throw new Error('Zero-PII check failed: private value detected');
      }
    } else if (v && typeof v === 'object') {
      if (seen.has(v)) throw new Error('Zero-PII check failed: cyclic value');
      seen.add(v); for (const item of Object.values(v)) visit(item); seen.delete(v);
    }
  };
  if (typeof value === 'string' && /^[\s]*[\[{]/.test(value)) {
    try { const parsed = JSON.parse(value); visit(parsed); return true; } catch (e) { if (e.message.startsWith('Zero-PII')) throw e; }
  }
  visit(value); return true;
}
const text = (v, limit = 200) => typeof v === 'string' ? sanitizeText(v).slice(0, limit) : '';
export const safeModelLabel = (v) => text(v, 120) || 'unknown';
const numbers = (source, fields) => Object.fromEntries(fields.filter((k) => source?.[k] === null || (typeof source?.[k] === 'number' && Number.isFinite(source[k]) && (source[k] >= 0 || /^(?:total)?CacheSaved|^cacheSaved/.test(k)))).map((k) => [k, source[k]]));
const texts = (source, fields) => Object.fromEntries(fields.filter((k) => typeof source?.[k] === 'string').map((k) => [k, text(source[k])]));
const bools = (source, fields) => Object.fromEntries(fields.filter((k) => typeof source?.[k] === 'boolean').map((k) => [k, source[k]]));
const array = (v) => Array.isArray(v) ? v : [];
const stamp = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z)?$/.test(v) && Number.isFinite(Date.parse(v)) ? v : null;
const METRICS = ['sessionsCount','callsCount','tasksCount','uncachedInputTokens','cacheReadTokens','cacheWriteTokens','outputTokens',
  'reasoningTokens','unsplitTokens','totalTokens','creditsUsed','directUsdCost','recordedUsd','estimatedUsd','actualUsd','actualCny',
  'uncachedBaselineUsd','cacheSavedUsd','cacheSavedCny','unpricedTokens','unpricedCredits','unknownCreditCount','invalidValueCount',
  'estUncachedInputTokens','estCacheReadTokens','estCacheWriteTokens','estOutputTokens','activityRecords','knownUsd','approxUsd',
  'unpricedActivityCount','pricedTokens','pricedCredits','directCostCount','toolEnvironmentCount','telemetryUnavailableToolCount'];
const vendorLabels = new Set(['OpenAI','Anthropic','Google','阿里 Qwen','智谱 GLM','DeepSeek','字节豆包 / 火山方舟',
  'MiniMax','月之暗面 Kimi','xAI','Tencent / Router','Other / Router']);
const LABELS = ['toolId','toolName','category','envId','precision','creditUnitLabel','rawModel','matchedLabel','matchedId','matchKind','vendor','costCoverage','pricingStatus'];
const publicEnv = (v) => typeof v === 'string' && /^(?:host|wsl-[1-9]\d*)$/.test(v) ? v : 'environment';
const SCOPES = new Set(['unknown','ledger','wsl','antigravity','codex','hermes','dreamina-jimeng','workbuddy','volcengine','volcengine-ark',
  'cline-family','cline','roo-code','roo-code-cn','shengsuan-cline','shengsuan-roo','kilo-code','qclaw-openclaw','qclaw','openclaw',
  'kimi','claude-code','doubao-work','trae-cn','universal-ide','cursor','minimax-hailuo','github-copilot','tencent-coding-copilot',
  'aws-kiro','tongyi-lingma','qoder','windsurf','zed-ai','aider','amp-code','augment-code','jetbrains-junie','baidu-comate','marscode','lm-studio','gemini-cli','grokbot','sheetagent','continue-dev','opencode','goose','cherry-studio','ollama']);
const WARNING_KINDS = new Set(['source-unreadable','history-unavailable','sqlite-source-unreadable','sqlite-row-limit','sqlite-native-runtime-unavailable','sqlite-native-timeout','sqlite-native-projection-limit','observation-limit','numeric-total-limit',
  'invalid-numeric-values','file-count-limit','directory-depth-limit','cline-task-unreadable','codex-index-unreadable','workbuddy-activity-unreadable',
  'json-size-limit','json-malformed','jsonl-unreadable','jsonl-malformed','jsonl-line-limit','jsonl-size-limit',
  'history-read-limit','legacy-history-excluded','incompatible-history-excluded','wsl-default-user-unavailable','wsl-home-unavailable','wsl-list-unavailable','wsl-distro-discovery-unavailable',
  'codex-index-missing-identity','codex-rollout-unreadable','codex-observation-identity-missing','codex-cumulative-attribution-limited','cline-usage-json-malformed']);
const publicWarning = (w) => ({ scope: SCOPES.has(w?.scope) ? w.scope : 'unknown',
  kind: WARNING_KINDS.has(w?.kind) ? w.kind : 'source-unreadable',
  ...numbers(w, ['count']), ...(w?.envId ? { envId: publicEnv(w.envId) } : {}) });
const creditRows = (rows) => array(rows).map((r) => ({ ...texts(r, ['toolId','toolName','creditUnitLabel']), ...numbers(r, ['creditsUsed','unpricedCredits','unknownCreditCount']) }));
function creditMap(v) {
  if (Array.isArray(v)) return creditRows(v);
  if (!v || Array.isArray(v) || typeof v !== 'object') return {};
  return Object.fromEntries(Object.entries(v).filter(([k, n]) => /^[a-z][a-z0-9-]{0,63}$/.test(k) && typeof n === 'number' && Number.isFinite(n) && n >= 0).map(([k,n]) => [text(k), n]));
}
function historyCoverage(v) {
  return { ...texts(v, ['status']), ...numbers(v, ['identifiableSources','retainedSources','transientObservations','incompleteSources',
    'legacyUnverifiedRows','legacyUnmappedRows','incompatibleParserRows','legacyLastObservedTokens']), ...bools(v, ['legacyBalancesIncluded','historyReadLimited','completeLifetime']),
    ...(v?.scope === 'observed-identifiable-sources' ? { scope: v.scope } : {}) };
}
function record(r = {}) {
  r = r && typeof r === 'object' ? r : {};
  const model = typeof r.rawModel === 'string' ? publicModelId(r.rawModel) : null;
  const metadata = model !== null ? publicModelMetadata(model) : null;
  return { ...texts(r, LABELS), ...numbers(r, METRICS), ...bools(r, ['installed','priceIsApproximate','hasUnpricedActivity','hasRecordedCost','hasUndatedUsage','sourceCoverageIncomplete']),
    ...(typeof r.envId === 'string' ? { envId: publicEnv(r.envId) } : {}),
    ...(['sqlite-readonly','wsl-native-sqlite'].includes(r.sourceType) ? { sourceType: r.sourceType } : {}),
    ...(model !== null ? { rawModel: model, matchedId: metadata?.id || model, matchedLabel: metadata?.label || model,
      vendor: metadata?.provider || (vendorLabels.has(r.vendor) ? r.vendor : inferVendorFromModel(model)) } : {}),
    ...(r.historyCoverage && typeof r.historyCoverage === 'object' ? { historyCoverage: historyCoverage(r.historyCoverage) } : {}),
    ...(Array.isArray(r.matchKinds) ? { matchKinds: r.matchKinds.filter((v) => ['exact','prefix','fuzzy','fallback','unknown','credit','activity-only','exact-prefix','alias'].includes(v)) } : {}),
    ...(Array.isArray(r.pricingStatuses) ? { pricingStatuses: r.pricingStatuses.filter((v) => ['verified','assumption','unknown'].includes(v)) } : {}),
    ...(typeof r.notes === 'string' ? { notes: text(r.notes, 500) } : {}),
    ...(Array.isArray(r.tools) ? { tools: r.tools.map((v) => text(v, 80)) } : {}),
    ...(r.unpricedCreditsByTool ? { unpricedCreditsByTool: creditMap(r.unpricedCreditsByTool) } : {}),
    ...(r.creditsByTool ? { creditsByTool: creditRows(r.creditsByTool) } : {}),
    ...(r.creditTotals ? { creditTotals: creditRows(r.creditTotals) } : {}) };
}
export function publicLicenseStatus(status = {}) {
  status = status && typeof status === 'object' ? status : {};
  const tier = ['pro_trial','pro_licensed','community_free'].includes(status.tier) ? status.tier : 'community_free';
  return { tier, active: status.active === true, ...numbers(status, ['daysRemaining']),
    ...texts(status, ['code','modeLabel']), ...bools(status, ['activationAvailable']),
    ...(stamp(status.trialStartedAt) ? { trialStartedAt: stamp(status.trialStartedAt) } : {}),
    ...(stamp(status.trialExpiresAt) ? { trialExpiresAt: stamp(status.trialExpiresAt) } : {}),
    ...(status.activationAvailable === true ? { checkoutUrl: 'https://kestreldevtools.site/radar.html#buy' } : {}) };
}
export function projectPublicReport(input = {}) {
  const r = input && typeof input === 'object' ? input : {}, s = r.summary || {}, pc = r.pricingCatalog || {};
  const output = {
    schemaVersion: 2, generatedAt: stamp(r.generatedAt), ...numbers(r, ['durationMs']),
    ...(r.dateRange && (stamp(r.dateRange.from) || stamp(r.dateRange.to))
      ? { dateRange: { from: stamp(r.dateRange.from), to: stamp(r.dateRange.to) } }
      : {}),
    pricingCatalog: { updatedAt: stamp(pc.updatedAt), asOf: stamp(pc.asOf), fxAsOf: stamp(pc.fxAsOf),
      fxStatus: ['verified','assumption'].includes(pc.fxStatus) ? pc.fxStatus : 'assumption',
      ...numbers(pc, ['usdToCny','modelCount','revision']),
      sourceType: ['embedded','cached-live'].includes(pc.sourceType) ? pc.sourceType : 'unknown' },
    license: publicLicenseStatus(r.license),
    summary: { ...record(s), ...numbers(s, ['detectedToolCount','totalSessions','totalCalls','totalTasks','totalCreditsUsed',
      'totalActualUsd','totalActualCny','totalCacheSavedUsd','totalCacheSavedCny','totalRecordedUsd','totalEstimatedUsd',
      'approximatePriceModelCount','cacheHitRatioPct','unpricedModelCount']), environmentsScanned: array(s.environmentsScanned).map(publicEnv) },
    tools: array(r.tools).map((t) => ({ ...record(t), models: array(t?.models).map(record) })),
    models: array(r.models).map(record), vendors: array(r.vendors).map(record),
    dailySeries: array(r.dailySeries).map((d) => ({ ...record(d), day: stamp(d?.day) })),
    ...(Array.isArray(r.dailyBreakdown)
      ? { dailyBreakdown: r.dailyBreakdown.map((d) => ({ ...record(d), day: stamp(d?.day) })) }
      : {}),
    ledgerStatus: r.ledgerStatus ? { ...numbers(r.ledgerStatus, ['ledgerRows','importedEvents','legacyRows']),
      ...texts(r.ledgerStatus, ['mode']), coverage: historyCoverage(r.ledgerStatus.coverage),
      historyTotals: numbers(r.ledgerStatus.historyTotals, [...METRICS, 'rotatedAwayTokens','retainedSources']) } : null,
    warnings: array(r.warnings).map(publicWarning),
  };
  for (const key of ['inputWarnings','sourceWarnings']) if (Array.isArray(r[key])) output[key] = r[key].map(publicWarning);
  for (const key of ['historyCoverage','coverage']) if (typeof r[key] === 'string') output[key] = text(r[key]);
  for (const key of ['creditTotals','creditsByTool']) if (r[key]) output[key] = creditRows(r[key]);
  if (r.unpricedCreditsByTool) output.unpricedCreditsByTool = creditMap(r.unpricedCreditsByTool);
  assertZeroPii(output); return output;
}
