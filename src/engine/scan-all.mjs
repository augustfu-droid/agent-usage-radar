/**
 * Scan local sources, reconcile supported history, and value the observed usage.
 */
import { discoverEnvironments } from '../utils/wsl-discovery.mjs';
import { projectPublicReport, publicLicenseStatus } from '../utils/sanitize.mjs';
import { loadPricingCatalog, estimateTokenCost, estimateCreditCost, inferVendorFromModel, publicModelId, publicModelMetadata } from '../pricing/catalog.mjs';
import { peekLicenseState } from '../license/trial-and-buyout.mjs';
import { reconcileToolHistory } from '../ledger/history-ledger.mjs';
import { scanAntigravity } from '../adapters/antigravity.mjs';
import { scanCodex } from '../adapters/codex.mjs';
import { scanHermes } from '../adapters/hermes.mjs';
import { scanDreamina } from '../adapters/dreamina.mjs';
import { scanWorkBuddy } from '../adapters/workbuddy.mjs';
import { scanVolcengine } from '../adapters/volcengine.mjs';
import { scanClineFamily } from '../adapters/cline-family.mjs';
import { scanQClawAndOpenClaw, scanKimi, scanClaudeCode } from '../adapters/qclaw-kimi-claude.mjs';
import { scanDoubaoWork, scanTraeCn, scanCursorAndIdeMatrix } from '../adapters/doubao-trae-universal.mjs';

const adapters = [
  ['antigravity', scanAntigravity], ['codex', scanCodex], ['hermes', scanHermes],
  ['dreamina-jimeng', scanDreamina], ['workbuddy', scanWorkBuddy], ['volcengine', scanVolcengine],
  ['cline-family', scanClineFamily], ['qclaw-openclaw', scanQClawAndOpenClaw],
  ['kimi', scanKimi], ['claude-code', scanClaudeCode], ['doubao-work', scanDoubaoWork],
  ['trae-cn', scanTraeCn], ['universal-ide', scanCursorAndIdeMatrix],
];

const tokenFields = ['uncachedInputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'outputTokens', 'unsplitTokens'];
const usageFields = ['sessionsCount', 'callsCount', 'tasksCount', ...tokenFields, 'reasoningTokens'];
const costFields = [
  'recordedUsd', 'estimatedUsd', 'cacheSavedUsd', 'uncachedBaselineUsd',
  'unpricedTokens', 'unpricedActivityCount', 'directCostCount', 'pricedTokens',
];
const round = (value, digits) => Number(value.toFixed(digits));
const total = (items, key) => items.reduce((sum, item) => sum + (item[key] ?? 0), 0);
const tokenTotal = (item) => tokenFields.reduce((sum, key) => sum + (item[key] ?? 0), 0);
const isCreditTool = (tool) => tool.precision === 'logged_credits' || tool.precision === 'exact_credits';
const bucketNumericFields = [
  ...usageFields, 'creditsUsed',
  'estUncachedInputTokens', 'estCacheReadTokens', 'estCacheWriteTokens', 'estOutputTokens', 'estUnsplitTokens',
  'directUsdCost', 'directCostCount', 'unknownCostCount', 'unknownCreditCount', 'estCredits', 'unmeasuredCallCount',
];

export function validateDateRange(range) {
  if (!range || (!range.from && !range.to)) return null;
  const check = (value) => {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      throw Object.assign(new Error('INVALID_DATE_RANGE'), { code: 'INVALID_DATE_RANGE' });
    }
    const parsed = new Date(`${value}T00:00:00Z`);
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
      throw Object.assign(new Error('INVALID_DATE_RANGE'), { code: 'INVALID_DATE_RANGE' });
    }
    return value;
  };
  const from = check(range.from);
  const to = check(range.to);
  if (from && to && from > to) {
    throw Object.assign(new Error('INVALID_DATE_RANGE'), { code: 'INVALID_DATE_RANGE' });
  }
  return from || to ? { from, to } : null;
}

function hasToolUndatedUsage(tool) {
  const days = tool.days ?? [];
  const modelTotals = {};
  for (const field of ['callsCount', 'tasksCount', 'directUsdCost', 'unmeasuredCallCount', 'creditsUsed', 'unknownCreditCount', ...tokenFields]) {
    modelTotals[field] = total(tool.models ?? [], field);
  }
  const dayModels = days.flatMap((d) => d.models ?? []);
  return ['callsCount', 'tasksCount', 'directUsdCost', 'unmeasuredCallCount', 'creditsUsed'].some(
    (field) => modelTotals[field] - total(dayModels, field) > 1e-8,
  ) || tokenTotal(modelTotals) !== tokenTotal(Object.fromEntries(tokenFields.map((f) => [f, total(dayModels, f)])))
    || modelTotals.unknownCreditCount > total(dayModels, 'unknownCreditCount');
}

export function filterRecordsByDateRange(records, dateRange) {
  const validRange = validateDateRange(dateRange);
  if (!validRange) return { records, excludedUndated: false };
  const { from, to } = validRange;
  let excludedUndated = false;
  const filtered = [];

  for (const tool of records) {
    if (hasToolUndatedUsage(tool)) excludedUndated = true;
    const matchingDays = (tool.days ?? []).filter((d) => (!from || d.day >= from) && (!to || d.day <= to));
    if (!matchingDays.length) continue;

    const modelMap = new Map();
    const totals = Object.fromEntries(bucketNumericFields.map((k) => [k, 0]));
    for (const day of matchingDays) {
      for (const m of day.models ?? []) {
        let entry = modelMap.get(m.rawModel);
        if (!entry) {
          entry = { rawModel: m.rawModel, ...Object.fromEntries(bucketNumericFields.map((k) => [k, 0])) };
          modelMap.set(m.rawModel, entry);
        }
        for (const k of bucketNumericFields) {
          const val = m[k] ?? 0;
          entry[k] += val;
          totals[k] += val;
        }
      }
    }
    const models = [...modelMap.values()];
    if (!models.length) continue;
    filtered.push({
      ...tool,
      ...totals,
      totalTokens: tokenTotal(totals),
      models,
      days: matchingDays,
    });
  }
  return { records: filtered, excludedUndated };
}

function priceModel(model, tool, catalog, asOf) {
  const directCostCount = model.directCostCount ?? 0;
  const recordedUsd = model.directUsdCost ?? 0;
  const rawModel = publicModelId(model.rawModel);
  const publicModel = publicModelMetadata(rawModel);
  const vendor = publicModel?.provider ?? inferVendorFromModel(rawModel, tool.toolName);
  const unpricedActivityCount = tool.precision === 'activity_only'
    ? (model.callsCount ?? 0) + (model.tasksCount ?? 0) + (model.sessionsCount ?? 0)
    : model.unmeasuredCallCount ?? 0;

  if (isCreditTool(tool)) {
    const estimate = estimateCreditCost(tool.toolId, model.estCredits ?? model.creditsUsed ?? 0, catalog, asOf);
    return {
      ...model, rawModel, totalTokens: tokenTotal(model), vendor,
      recordedUsd, directCostCount, estimatedUsd: estimate.estimatedUsd,
      unpricedCredits: estimate.unpricedCredits, pricedCredits: estimate.pricedCredits,
      unknownCreditCount: model.unknownCreditCount ?? 0, unpricedActivityCount,
      pricingStatus: estimate.pricingStatus, priceIsApproximate: estimate.pricedCredits > 0,
    };
  }

  if (tool.precision === 'activity_only') {
    return {
      ...model, rawModel, totalTokens: tokenTotal(model), vendor,
      recordedUsd, directCostCount, estimatedUsd: 0, unpricedActivityCount,
      pricingStatus: 'unknown',
    };
  }

  const priceId = publicModel?.billingUnit === 'million_tokens' && Object.hasOwn(catalog.llmModels, publicModel.id)
    ? publicModel.id : 'unknown';
  const estimate = estimateTokenCost(priceId, {
    uncachedInputTokens: model.estUncachedInputTokens ?? 0,
    cacheReadTokens: model.estCacheReadTokens ?? 0,
    cacheWriteTokens: model.estCacheWriteTokens ?? 0,
    outputTokens: model.estOutputTokens ?? 0,
    unsplitTokens: model.estUnsplitTokens ?? 0,
  }, catalog, asOf);
  return {
    ...model, rawModel, totalTokens: tokenTotal(model), vendor,
    matchedId: publicModel?.id ?? rawModel, matchedLabel: publicModel?.label,
    matchKind: estimate.matchKind === 'fallback' ? estimate.matchKind : publicModel.matchKind,
    pricingStatus: estimate.pricingStatus,
    priceIsApproximate: estimate.pricedTokens > 0,
    recordedUsd, directCostCount, estimatedUsd: estimate.estimatedUsd,
    uncachedBaselineUsd: estimate.uncachedBaselineUsd, cacheSavedUsd: estimate.cacheSavedUsd,
    unpricedTokens: estimate.unpricedTokens, pricedTokens: estimate.pricedTokens,
    unpricedActivityCount,
  };
}

function costCoverage(item, pricedCredits = 0, hasUnpricedCredits = false) {
  const incomplete = (item.unpricedTokens ?? 0) > 0 || (item.unpricedActivityCount ?? 0) > 0 || hasUnpricedCredits;
  if (!incomplete) return 'full';
  return (item.pricedTokens ?? 0) > 0 || (item.directCostCount ?? 0) > 0 || pricedCredits > 0 ? 'partial' : 'none';
}

function sumModels(models) {
  return Object.fromEntries([...usageFields, ...costFields].map((key) => [key, total(models, key)]));
}

function addCredit(credits, tool, model) {
  if (!isCreditTool(tool) || !(model.creditsUsed || model.unknownCreditCount || model.tasksCount)) return;
  mergeCredit(credits, tool, model);
}

function mergeCredit(credits, { toolId, toolName, creditUnitLabel }, metrics) {
  if (!credits.has(toolId)) credits.set(toolId, { toolId, toolName, creditUnitLabel });
  const entry = credits.get(toolId);
  for (const key of ['creditsUsed', 'unpricedCredits', 'pricedCredits', 'unknownCreditCount']) {
    entry[key] = (entry[key] ?? 0) + (metrics[key] ?? 0);
  }
}

function creditBreakdown(credits) {
  return {
    creditsByTool: credits,
    unpricedCreditsByTool: credits.filter((item) => item.unpricedCredits > 0 || item.unknownCreditCount > 0),
  };
}

function usdFields(item, usdToCny, digits = 4) {
  const recorded = item.recordedUsd ?? 0;
  const estimated = item.estimatedUsd ?? 0;
  const saved = item.cacheSavedUsd ?? 0;
  return {
    recordedUsd: round(recorded, digits),
    estimatedUsd: round(estimated, digits),
    actualUsd: round(recorded + estimated, digits),
    actualCny: round((recorded + estimated) * usdToCny, 2),
    cacheSavedUsd: round(saved, digits),
    cacheSavedCny: round(saved * usdToCny, 2),
    uncachedBaselineUsd: round(item.uncachedBaselineUsd ?? 0, digits),
  };
}

function creditCoverage(metrics, creditsByTool) {
  return costCoverage(metrics, total(creditsByTool, 'pricedCredits'),
    creditsByTool.some((item) => item.unpricedCredits > 0 || item.unknownCreditCount > 0));
}

function addToGroup(group, tool, model) {
  if (group.tools) group.tools.add(tool.toolName);
  for (const key of [...usageFields, ...costFields]) group[key] = (group[key] ?? 0) + (model[key] ?? 0);
  if (model.matchKind) group.matchKinds?.add(model.matchKind);
  if (model.pricingStatus) group.pricingStatuses?.add(model.pricingStatus);
  group.priceIsApproximate ||= model.priceIsApproximate === true;
  addCredit(group.credits, tool, model);
}

function formatGroup({ credits, tools, matchKinds, pricingStatuses, ...group }, usdToCny) {
  const creditsByTool = [...credits.values()];
  const costs = usdFields(group, usdToCny);
  return {
    ...group, ...costs,
    totalTokens: tokenTotal(group),
    ...(tools ? { tools: [...tools] } : {}),
    ...(matchKinds ? { matchKinds: [...matchKinds].sort() } : {}),
    ...(pricingStatuses ? { pricingStatuses: [...pricingStatuses].sort() } : {}),
    ...creditBreakdown(creditsByTool),
    costCoverage: creditCoverage(group, creditsByTool),
  };
}

export function aggregateRecords(records, catalog, asOf = catalog.updatedAt, dateRange = null) {
  const validRange = validateDateRange(dateRange);
  const { records: scopedRecords, excludedUndated } = filterRecordsByDateRange(records, validRange);
  const usdToCny = catalog.usdToCny;
  const modelGroups = new Map();
  const vendorGroups = new Map();
  const dayGroups = new Map();
  const dailyBreakdown = [];
  const allCredits = new Map();
  const totals = [];
  const tools = [];
  let hasUndatedUsage = excludedUndated;

  for (const tool of scopedRecords) {
    const models = tool.models.map((model) => priceModel(model, tool, catalog, asOf));
    const metrics = sumModels(models);
    const credits = new Map();
    for (const model of models) {
      const modelKey = JSON.stringify([model.vendor, model.matchedId ?? model.rawModel]);
      if (!modelGroups.has(modelKey)) {
        modelGroups.set(modelKey, {
          rawModel: model.matchedId ?? model.rawModel, matchedLabel: model.matchedLabel, vendor: model.vendor,
          tools: new Set(), credits: new Map(), matchKinds: new Set(), pricingStatuses: new Set(),
        });
      }
      if (!vendorGroups.has(model.vendor)) {
        vendorGroups.set(model.vendor, {
          vendor: model.vendor, tools: new Set(), credits: new Map(), matchKinds: new Set(), pricingStatuses: new Set(),
        });
      }
      addToGroup(modelGroups.get(modelKey), tool, model);
      addToGroup(vendorGroups.get(model.vendor), tool, model);
      addCredit(credits, tool, model);
    }
    const creditsByTool = [...credits.values()];
    for (const entry of creditsByTool) mergeCredit(allCredits, entry, entry);
    totals.push(metrics);
    const { days, models: _sourceModels, ...toolFields } = tool;
    tools.push({
      ...toolFields, ...metrics, ...usdFields(metrics, usdToCny),
      ...creditBreakdown(creditsByTool), costCoverage: creditCoverage(metrics, creditsByTool),
      totalTokens: tokenTotal(metrics),
      models: models.map((model) => ({
        ...model, ...usdFields(model, usdToCny),
        costCoverage: costCoverage(model, model.pricedCredits, model.unpricedCredits > 0 || model.unknownCreditCount > 0),
      })).sort((a, b) => b.actualUsd - a.actualUsd || b.totalTokens - a.totalTokens),
    });

    const dated = { credits: new Map() };
    for (const day of days ?? []) {
      if (!dayGroups.has(day.day)) dayGroups.set(day.day, { day: day.day, credits: new Map() });
      const group = dayGroups.get(day.day);
      for (const model of day.models ?? []) {
        const priced = priceModel(model, tool, catalog, asOf);
        addToGroup(group, tool, priced);
        addToGroup(dated, tool, priced);

        const rowCreditsMap = new Map();
        addCredit(rowCreditsMap, tool, priced);
        const rowCredits = [...rowCreditsMap.values()];
        const costs = usdFields(priced, usdToCny);
        const coverage = costCoverage(
          priced,
          priced.pricedCredits ?? 0,
          (priced.unpricedCredits ?? 0) > 0 || (priced.unknownCreditCount ?? 0) > 0,
        );
        dailyBreakdown.push({
          day: day.day,
          toolId: tool.toolId,
          toolName: tool.toolName,
          envId: tool.envId,
          category: tool.category,
          precision: tool.precision,
          ...(tool.creditUnitLabel ? { creditUnitLabel: tool.creditUnitLabel } : {}),
          rawModel: priced.rawModel,
          matchedId: priced.matchedId ?? priced.rawModel,
          matchedLabel: priced.matchedLabel ?? priced.rawModel,
          vendor: priced.vendor,
          sessionsCount: priced.sessionsCount ?? 0,
          callsCount: priced.callsCount ?? 0,
          tasksCount: priced.tasksCount ?? 0,
          uncachedInputTokens: priced.uncachedInputTokens ?? 0,
          cacheReadTokens: priced.cacheReadTokens ?? 0,
          cacheWriteTokens: priced.cacheWriteTokens ?? 0,
          outputTokens: priced.outputTokens ?? 0,
          unsplitTokens: priced.unsplitTokens ?? 0,
          totalTokens: priced.totalTokens ?? 0,
          creditsUsed: priced.creditsUsed ?? 0,
          unpricedCredits: priced.unpricedCredits ?? 0,
          pricedCredits: priced.pricedCredits ?? 0,
          unknownCreditCount: priced.unknownCreditCount ?? 0,
          recordedUsd: costs.recordedUsd,
          estimatedUsd: costs.estimatedUsd,
          actualUsd: costs.actualUsd,
          actualCny: costs.actualCny,
          cacheSavedUsd: costs.cacheSavedUsd,
          cacheSavedCny: costs.cacheSavedCny,
          uncachedBaselineUsd: costs.uncachedBaselineUsd,
          unpricedTokens: priced.unpricedTokens ?? 0,
          pricedTokens: priced.pricedTokens ?? 0,
          unpricedActivityCount: priced.unpricedActivityCount ?? 0,
          directCostCount: priced.directCostCount ?? 0,
          costCoverage: coverage,
          ...(priced.matchKind ? { matchKinds: [priced.matchKind] } : {}),
          ...(priced.pricingStatus ? { pricingStatuses: [priced.pricingStatus] } : {}),
          ...(rowCredits.length ? creditBreakdown(rowCredits) : {}),
        });
      }
    }
    const datedCredits = dated.credits.get(tool.toolId);
    if (['callsCount', 'tasksCount', 'recordedUsd', 'unpricedActivityCount'].some((field) => metrics[field] - (dated[field] ?? 0) > 1e-8)
      || tokenTotal(metrics) !== tokenTotal(dated)
      || total(models, 'creditsUsed') - (datedCredits?.creditsUsed ?? 0) > 1e-8
      || total(models, 'unknownCreditCount') > (datedCredits?.unknownCreditCount ?? 0)) {
      hasUndatedUsage = true;
    }
  }

  const metrics = sumModels(totals);
  const creditsByTool = [...allCredits.values()];
  const cost = usdFields(metrics, usdToCny, 2);
  const modelRollup = [...modelGroups.values()].map((item) => formatGroup(item, usdToCny));
  const inputTokens = metrics.uncachedInputTokens + metrics.cacheReadTokens + metrics.cacheWriteTokens;
  return {
    ...(validRange ? { dateRange: validRange } : {}),
    tools: tools.sort((a, b) => b.totalTokens - a.totalTokens || b.tasksCount - a.tasksCount || b.callsCount - a.callsCount),
    models: modelRollup.sort((a, b) => b.totalTokens - a.totalTokens || b.actualUsd - a.actualUsd),
    vendors: [...vendorGroups.values()].map((item) => formatGroup(item, usdToCny))
      .sort((a, b) => b.actualUsd - a.actualUsd || b.totalTokens - a.totalTokens),
    dailySeries: [...dayGroups.values()].map((group) => {
      const view = formatGroup(group, usdToCny);
      return {
        ...view, knownUsd: view.actualUsd,
        approxUsd: view.costCoverage === 'full' ? view.actualUsd : null,
        hasUnpricedActivity: view.costCoverage !== 'full',
      };
    }).sort((a, b) => a.day.localeCompare(b.day)),
    dailyBreakdown: dailyBreakdown.sort((a, b) => a.day.localeCompare(b.day) || b.actualUsd - a.actualUsd || b.totalTokens - a.totalTokens),
    summary: {
      ...metrics,
      detectedToolCount: new Set(tools.map((tool) => tool.toolId)).size,
      toolEnvironmentCount: tools.length,
      telemetryUnavailableToolCount: new Set(tools.filter((tool) => tool.precision === 'activity_only' && !tool.models.length)
        .map((tool) => tool.toolId)).size,
      totalSessions: metrics.sessionsCount,
      totalCalls: total(tools.filter((tool) => tool.precision !== 'activity_only'), 'callsCount'),
      totalTasks: total(tools.filter(isCreditTool), 'tasksCount'),
      activityRecords: total(tools.filter((tool) => tool.precision === 'activity_only'), 'unpricedActivityCount'),
      approximatePriceModelCount: modelRollup.filter((model) => model.priceIsApproximate).length,
      invalidValueCount: total(tools, 'invalidValueCount'),
      totalTokens: tokenTotal(metrics),
      totalCreditsUsed: creditsByTool.length <= 1 ? creditsByTool[0]?.creditsUsed ?? 0 : null,
      ...creditBreakdown(creditsByTool),
      totalActualUsd: cost.actualUsd,
      totalActualCny: cost.actualCny,
      totalRecordedUsd: cost.recordedUsd,
      totalEstimatedUsd: cost.estimatedUsd,
      totalCacheSavedUsd: cost.cacheSavedUsd,
      totalCacheSavedCny: cost.cacheSavedCny,
      costCoverage: creditCoverage(metrics, creditsByTool),
      cacheHitRatioPct: inputTokens > 0 ? round((metrics.cacheReadTokens / inputTokens) * 100, 1) : 0,
      hasUndatedUsage,
    },
  };
}

export async function runFullScan(options = {}) {
  const startedAt = Date.now();
  const dateRange = validateDateRange(options.dateRange);
  const catalog = loadPricingCatalog();
  const warnings = [];
  const environments = options.environments ?? discoverEnvironments({
    includeWsl: options.includeWsl !== false,
    onWarning: (kind) => warnings.push({ scope: 'wsl', kind }),
  });
  const envIds = environments.map((env) => env.envId);
  const current = [];
  let wslIndex = 0;
  const envLabels = new Map(environments.map((env) => [env.envId, env.isWsl ? 'wsl-' + (++wslIndex) : 'host']));

  async function runAdapter(scope, scan, environment) {
    try {
      const results = await scan(environment);
      for (const record of Array.isArray(results) ? results : [results]) {
        if (record?.installed) current.push(record);
      }
    } catch {
      warnings.push({ scope, kind: 'source-unreadable', envId: envLabels.get(environment.envId) });
    }
  }

  for (const environment of environments) {
    await Promise.all(adapters.map(([scope, scan]) => runAdapter(scope, scan, environment)));
  }

  // Read-only: a free `scan` must not start the 14-day clock. The history
  // ledger is the part of the scan that Pro pays for, so it follows a trial
  // that has actually begun, not one that is merely still available.
  const license = publicLicenseStatus(peekLicenseState());
  const entitlementStarted = license.tier === 'pro_licensed' || license.code === 'TRIAL_ACTIVE';
  let ledgerStatus = null;
  let records = current;
  if (entitlementStarted) {
    try {
      const history = reconcileToolHistory(current, {
        envIds, dbPath: options.historyDbPath, persist: options.persistLedger !== false,
      });
      records = history.records;
      ledgerStatus = { ledgerRows: history.ledgerRows, coverage: history.coverage, historyTotals: history.historyTotals };
    } catch {
      warnings.push({ scope: 'ledger', kind: 'history-unavailable' });
    }
  }
  const sourceWarnings = new Map();
  for (const record of new Set([...current, ...records])) {
    for (const kind of record.sourceWarnings ?? []) {
      const envId = envLabels.get(record.envId);
      const key = JSON.stringify([record.toolId, kind, envId]);
      const count = Math.max(sourceWarnings.get(key)?.count ?? 0, record.sourceWarningCounts?.[kind] ?? 1);
      sourceWarnings.set(key, { scope: record.toolId, kind, envId, count });
    }
  }
  warnings.push(...sourceWarnings.values());

  if (ledgerStatus?.coverage?.historyReadLimited) warnings.push({ scope: 'ledger', kind: 'history-read-limit' });
  if (ledgerStatus?.coverage?.incompatibleParserRows > 0) warnings.push({
    scope: 'ledger', kind: 'incompatible-history-excluded', count: ledgerStatus.coverage.incompatibleParserRows,
  });
  if (ledgerStatus?.coverage?.legacyUnverifiedRows > 0) warnings.push({
    scope: 'ledger', kind: 'legacy-history-excluded', count: ledgerStatus.coverage.legacyUnverifiedRows,
  });
  const usdToCny = catalog.usdToCny;
  const asOf = new Date().toISOString().slice(0, 10);
  const { summary, dailySeries, dailyBreakdown, dateRange: appliedRange, ...grouped } = aggregateRecords(records, catalog, asOf, dateRange);
  grouped.tools = grouped.tools.map((tool) => ({ ...tool, envId: envLabels.get(tool.envId) ?? 'unknown' }));
  const publicDailyBreakdown = dailyBreakdown.map((item) => ({ ...item, envId: envLabels.get(item.envId) ?? 'unknown' }));
  const sourceCoverageIncomplete = warnings.length > 0 || summary.invalidValueCount > 0 || summary.telemetryUnavailableToolCount > 0;
  return projectPublicReport({
    schemaVersion: 2,
    generatedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    ...(appliedRange ? { dateRange: appliedRange } : {}),
    pricingCatalog: {
      updatedAt: catalog.updatedAt, asOf, revision: catalog.revision, sourceType: catalog._sourceType,
      usdToCny, fxAsOf: catalog.fx?.asOf ?? catalog.updatedAt, fxStatus: catalog.fx?.status ?? 'assumption',
      modelCount: Object.keys(catalog.llmModels).length,
    },
    license,
    summary: { ...summary, environmentsScanned: [...envLabels.values()], sourceCoverageIncomplete },
    ...grouped,
    dailySeries,
    dailyBreakdown: publicDailyBreakdown,
    ledgerStatus,
    warnings,
  });
}
