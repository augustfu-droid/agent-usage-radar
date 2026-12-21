/**
 * Monthly & daily AI spend burn-rate forecasting engine.
 *
 * Pure, deterministic, Zero-PII math over the aggregated scan report.
 * Explicitly separates direct recorded API spend from API-equivalent token
 * estimates so users never confuse subscription-equivalent value with an
 * invoice, and produces an actionable exhaustion date + top burn drivers.
 */

const DAY_MS = 86_400_000;
const round2 = (n) => Number(Number(n || 0).toFixed(2));
const round4 = (n) => Number(Number(n || 0).toFixed(4));

function parseUtcDay(dayStr) {
  if (typeof dayStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dayStr)) {
    throw Object.assign(new Error('INVALID_DATE'), { code: 'INVALID_DATE' });
  }
  const ms = Date.parse(`${dayStr}T00:00:00Z`);
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== dayStr) {
    throw Object.assign(new Error('INVALID_DATE'), { code: 'INVALID_DATE' });
  }
  return ms;
}

function formatUtcDay(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

function addUtcDays(dayStr, deltaDays) {
  return formatUtcDay(parseUtcDay(dayStr) + deltaDays * DAY_MS);
}

function daysBetweenInclusive(startDay, endDay) {
  return Math.floor((parseUtcDay(endDay) - parseUtcDay(startDay)) / DAY_MS) + 1;
}

function monthBounds(todayStr) {
  const year = Number(todayStr.slice(0, 4));
  const month = Number(todayStr.slice(5, 7)); // 1..12
  const dayOfMonth = Number(todayStr.slice(8, 10));
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const monthPrefix = todayStr.slice(0, 7);
  return {
    month: monthPrefix,
    monthStart: `${monthPrefix}-01`,
    monthEnd: `${monthPrefix}-${String(daysInMonth).padStart(2, '0')}`,
    dayOfMonth,
    daysInMonth,
    remainingDaysAfterToday: Math.max(0, daysInMonth - dayOfMonth),
  };
}

function rowSpend(row, recordedOnly) {
  if (!row) return 0;
  if (recordedOnly) return Number(row.recordedUsd ?? 0);
  return Number(row.actualUsd ?? row.knownUsd ?? ((row.recordedUsd ?? 0) + (row.estimatedUsd ?? 0)));
}

function rowRecorded(row) {
  return Number(row?.recordedUsd ?? 0);
}

function rowEstimated(row) {
  return Number(row?.estimatedUsd ?? 0);
}

function buildTopDrivers(dailyBreakdown, windowStart, today, effectiveWindowDays, recordedOnly) {
  const toolMap = new Map();
  const modelMap = new Map();
  let windowTotal = 0;

  for (const row of dailyBreakdown ?? []) {
    if (!row?.day || row.day < windowStart || row.day > today) continue;
    const spend = rowSpend(row, recordedOnly);
    if (!Number.isFinite(spend) || spend <= 0) continue;
    windowTotal += spend;

    const toolKey = `${row.envId || 'host'}::${row.toolName || row.toolId || 'unknown'}`;
    if (!toolMap.has(toolKey)) {
      toolMap.set(toolKey, {
        toolId: row.toolId || 'unknown',
        toolName: row.toolName || row.toolId || 'unknown',
        envId: row.envId || 'host',
        spendUsd: 0,
        recordedUsd: 0,
        estimatedUsd: 0,
        tokens: 0,
      });
    }
    const t = toolMap.get(toolKey);
    t.spendUsd += spend;
    t.recordedUsd += rowRecorded(row);
    t.estimatedUsd += rowEstimated(row);
    t.tokens += Number(row.totalTokens ?? 0);

    const modelId = row.matchedId || row.rawModel || 'unknown';
    const modelKey = `${row.vendor || 'unknown'}::${modelId}`;
    if (!modelMap.has(modelKey)) {
      modelMap.set(modelKey, {
        model: modelId,
        vendor: row.vendor || 'unknown',
        spendUsd: 0,
        recordedUsd: 0,
        estimatedUsd: 0,
        tokens: 0,
      });
    }
    const m = modelMap.get(modelKey);
    m.spendUsd += spend;
    m.recordedUsd += rowRecorded(row);
    m.estimatedUsd += rowEstimated(row);
    m.tokens += Number(row.totalTokens ?? 0);
  }

  const finalize = (entries) => [...entries.values()]
    .sort((a, b) => b.spendUsd - a.spendUsd || b.tokens - a.tokens)
    .slice(0, 5)
    .map((item) => ({
      ...item,
      spendUsd: round2(item.spendUsd),
      recordedUsd: round2(item.recordedUsd),
      estimatedUsd: round2(item.estimatedUsd),
      dailyBurnUsd: round2(item.spendUsd / effectiveWindowDays),
      sharePct: windowTotal > 0 ? round2((item.spendUsd / windowTotal) * 100) : 0,
    }));

  return {
    topTools: finalize(toolMap),
    topModels: finalize(modelMap),
  };
}

/**
 * Compute daily & monthly budget status, burn-rate runway, projected month-end
 * spend, exhaustion date, safe daily cap, and top burn drivers.
 */
export function computeBudgetForecast(report, {
  monthlyBudgetUsd = null,
  dailyBudgetUsd = null,
  windowDays = 7,
  recordedOnly = false,
  now = new Date(),
} = {}) {
  const validMonthly = monthlyBudgetUsd === null || monthlyBudgetUsd === undefined
    ? null
    : Number(monthlyBudgetUsd);
  const validDaily = dailyBudgetUsd === null || dailyBudgetUsd === undefined
    ? null
    : Number(dailyBudgetUsd);

  if (validMonthly !== null && (!Number.isFinite(validMonthly) || validMonthly <= 0)) {
    throw Object.assign(new Error('INVALID_BUDGET'), { code: 'INVALID_BUDGET' });
  }
  if (validDaily !== null && (!Number.isFinite(validDaily) || validDaily <= 0)) {
    throw Object.assign(new Error('INVALID_BUDGET'), { code: 'INVALID_BUDGET' });
  }
  if (validMonthly === null && validDaily === null) {
    throw Object.assign(new Error('BUDGET_REQUIRED'), { code: 'BUDGET_REQUIRED' });
  }

  const win = Number(windowDays);
  if (!Number.isInteger(win) || win < 1 || win > 31) {
    throw Object.assign(new Error('INVALID_WINDOW'), { code: 'INVALID_WINDOW' });
  }

  const today = typeof now === 'string'
    ? (parseUtcDay(now), now)
    : formatUtcDay(now instanceof Date ? now.getTime() : Number(now));
  const mb = monthBounds(today);
  const windowStart = addUtcDays(today, -(win - 1));

  const series = (report?.dailySeries ?? [])
    .filter((row) => typeof row?.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.day) && row.day <= today)
    .sort((a, b) => a.day.localeCompare(b.day));

  const todayRow = series.find((r) => r.day === today) ?? null;
  const mtdRows = series.filter((r) => r.day >= mb.monthStart && r.day <= today);
  const windowRows = series.filter((r) => r.day >= windowStart && r.day <= today);

  const firstObservedDay = series.length > 0 ? series[0].day : null;
  const observedSpanDays = firstObservedDay ? daysBetweenInclusive(firstObservedDay, today) : 1;
  const effectiveWindowDays = Math.max(1, Math.min(win, observedSpanDays));

  const sumBy = (rows, fn) => rows.reduce((acc, r) => acc + fn(r), 0);

  const mtdSpend = sumBy(mtdRows, (r) => rowSpend(r, recordedOnly));
  const mtdRecorded = sumBy(mtdRows, rowRecorded);
  const mtdEstimated = sumBy(mtdRows, rowEstimated);

  const windowSpend = sumBy(windowRows, (r) => rowSpend(r, recordedOnly));
  const windowRecorded = sumBy(windowRows, rowRecorded);
  const windowEstimated = sumBy(windowRows, rowEstimated);
  const activeDaysInWindow = windowRows.filter((r) => rowSpend(r, recordedOnly) > 0).length;

  const dailyBurnUsd = windowSpend / effectiveWindowDays;
  const mtdDailyAvgUsd = mtdSpend / mb.dayOfMonth;

  const todaySpend = rowSpend(todayRow, recordedOnly);
  const todayRecorded = rowRecorded(todayRow);
  const todayEstimated = rowEstimated(todayRow);

  const coverageIncomplete = Boolean(
    report?.summary?.sourceCoverageIncomplete
    || report?.summary?.hasUndatedUsage
    || windowRows.some((r) => r.hasUnpricedActivity === true)
    || mtdRows.some((r) => r.hasUnpricedActivity === true)
  );

  const estimatedSharePct = (mtdRecorded + mtdEstimated) > 0
    ? round2((mtdEstimated / (mtdRecorded + mtdEstimated)) * 100)
    : 0;

  let monthly = null;
  if (validMonthly !== null) {
    const remainingUsd = validMonthly - mtdSpend;
    const projectedMonthEndUsd = mtdSpend + dailyBurnUsd * mb.remainingDaysAfterToday;
    const projectedOverrunUsd = Math.max(0, projectedMonthEndUsd - validMonthly);
    const utilizationPct = (mtdSpend / validMonthly) * 100;
    const impliedDailyBudgetUsd = validMonthly / mb.daysInMonth;
    const safeDailyCapUsd = mb.remainingDaysAfterToday > 0
      ? Math.max(0, remainingUsd / mb.remainingDaysAfterToday)
      : 0;

    let status = 'on_track';
    let willExhaustThisMonth = false;
    let daysUntilExhaustion = null;
    let exhaustionDate = null;
    let crossedOnDate = null;

    if (mtdSpend >= validMonthly) {
      status = 'over_budget';
      willExhaustThisMonth = true;
      daysUntilExhaustion = 0;
      let running = 0;
      for (const r of mtdRows) {
        running += rowSpend(r, recordedOnly);
        if (running >= validMonthly) {
          crossedOnDate = r.day;
          break;
        }
      }
      exhaustionDate = crossedOnDate ?? today;
    } else if (dailyBurnUsd <= 0) {
      status = utilizationPct >= 80 ? 'caution' : 'on_track';
    } else {
      const rawRunway = remainingUsd / dailyBurnUsd;
      if (rawRunway <= mb.remainingDaysAfterToday) {
        willExhaustThisMonth = true;
        daysUntilExhaustion = Math.max(1, Math.ceil(rawRunway));
        const candidate = addUtcDays(today, daysUntilExhaustion);
        exhaustionDate = candidate > mb.monthEnd ? mb.monthEnd : candidate;
        status = 'projected_overrun';
      } else {
        daysUntilExhaustion = Math.floor(rawRunway);
        status = utilizationPct >= 80 ? 'caution' : 'on_track';
      }
    }

    monthly = {
      budgetUsd: round2(validMonthly),
      impliedDailyBudgetUsd: round2(impliedDailyBudgetUsd),
      mtdSpendUsd: round2(mtdSpend),
      mtdRecordedUsd: round2(mtdRecorded),
      mtdEstimatedUsd: round2(mtdEstimated),
      remainingUsd: round2(remainingUsd),
      utilizationPct: round2(utilizationPct),
      projectedMonthEndUsd: round2(projectedMonthEndUsd),
      projectedOverrunUsd: round2(projectedOverrunUsd),
      willExhaustThisMonth,
      daysUntilExhaustion,
      exhaustionDate,
      safeDailyCapUsd: round2(safeDailyCapUsd),
      status,
    };
  }

  let daily = null;
  if (validDaily !== null) {
    const remainingUsd = validDaily - todaySpend;
    const utilizationPct = (todaySpend / validDaily) * 100;
    const overBudget = todaySpend > validDaily;
    const status = overBudget ? 'over_budget' : utilizationPct >= 80 ? 'caution' : 'on_track';
    daily = {
      budgetUsd: round2(validDaily),
      todaySpendUsd: round2(todaySpend),
      todayRecordedUsd: round2(todayRecorded),
      todayEstimatedUsd: round2(todayEstimated),
      remainingUsd: round2(remainingUsd),
      utilizationPct: round2(utilizationPct),
      overBudget,
      status,
    };
  }

  let action = 'ok';
  let summaryLine = 'Within budget — normal model selection.';
  if (daily?.overBudget || monthly?.status === 'over_budget') {
    action = 'over_budget';
    summaryLine = monthly?.status === 'over_budget'
      ? `Monthly budget ($${monthly.budgetUsd.toFixed(2)}) already exceeded (MTD $${monthly.mtdSpendUsd.toFixed(2)}). Switch to low-cost models or pause non-essential runs.`
      : `Daily budget ($${daily.budgetUsd.toFixed(2)}) exceeded today ($${daily.todaySpendUsd.toFixed(2)}). Switch to a cheaper model or pause non-essential runs.`;
  } else if (monthly?.willExhaustThisMonth || (daily && daily.utilizationPct >= 80)) {
    action = 'downgrade_model';
    summaryLine = monthly?.willExhaustThisMonth
      ? `At $${round2(dailyBurnUsd).toFixed(2)}/day, you will hit $${monthly.budgetUsd.toFixed(2)} on ${monthly.exhaustionDate} (${monthly.daysUntilExhaustion}d left). Cut pace to <= $${monthly.safeDailyCapUsd.toFixed(2)}/day or downgrade models.`
      : `Used ${daily.utilizationPct.toFixed(1)}% of today's $${daily.budgetUsd.toFixed(2)} budget ($${daily.remainingUsd.toFixed(2)} left). Downgrade routine tasks to a smaller model.`;
  } else if ((monthly && monthly.utilizationPct >= 75) || (daily && daily.utilizationPct >= 60)) {
    action = 'caution';
    summaryLine = monthly
      ? `On track ($${monthly.projectedMonthEndUsd.toFixed(2)} projected vs $${monthly.budgetUsd.toFixed(2)}), but already at ${monthly.utilizationPct.toFixed(1)}% of monthly budget.`
      : `Moderate daily pace (${daily.utilizationPct.toFixed(1)}% of $${daily.budgetUsd.toFixed(2)} used today).`;
  } else if (monthly) {
    summaryLine = `On track: projected $${monthly.projectedMonthEndUsd.toFixed(2)} / $${monthly.budgetUsd.toFixed(2)} by ${mb.monthEnd} ($${round2(monthly.budgetUsd - monthly.projectedMonthEndUsd).toFixed(2)} projected headroom).`;
  } else if (daily) {
    summaryLine = `On track today: $${daily.todaySpendUsd.toFixed(2)} / $${daily.budgetUsd.toFixed(2)} ($${daily.remainingUsd.toFixed(2)} remaining).`;
  }

  const drivers = buildTopDrivers(report?.dailyBreakdown, windowStart, today, effectiveWindowDays, recordedOnly);

  return {
    asOfDate: today,
    month: mb.month,
    monthStart: mb.monthStart,
    monthEnd: mb.monthEnd,
    dayOfMonth: mb.dayOfMonth,
    daysInMonth: mb.daysInMonth,
    remainingDaysAfterToday: mb.remainingDaysAfterToday,
    spendBasis: recordedOnly ? 'recorded_only' : 'known_total',
    burnRate: {
      windowDaysRequested: win,
      effectiveWindowDays,
      windowStart,
      activeDaysInWindow,
      windowSpendUsd: round2(windowSpend),
      windowRecordedUsd: round2(windowRecorded),
      windowEstimatedUsd: round2(windowEstimated),
      dailyBurnUsd: round4(dailyBurnUsd),
      dailyBurnDisplayUsd: round2(dailyBurnUsd),
      mtdDailyAvgUsd: round2(mtdDailyAvgUsd),
    },
    monthly,
    daily,
    trust: {
      mtdRecordedUsd: round2(mtdRecorded),
      mtdEstimatedUsd: round2(mtdEstimated),
      estimatedSharePct,
      coverageIncomplete,
      mostlyEstimated: !recordedOnly && estimatedSharePct >= 80 && (mtdRecorded + mtdEstimated) > 0,
    },
    recommendation: {
      action,
      summary: summaryLine,
    },
    topTools: drivers.topTools,
    topModels: drivers.topModels,
    recentWindowDays: windowRows.map((r) => ({
      day: r.day,
      spendUsd: round2(rowSpend(r, recordedOnly)),
      recordedUsd: round2(rowRecorded(r)),
      estimatedUsd: round2(rowEstimated(r)),
      totalTokens: Number(r.totalTokens ?? 0),
    })),
  };
}

/**
 * Format a clean, scannable terminal report for `agent-radar budget`.
 */
export function formatBudgetTerminal(forecast) {
  const lines = [];
  const f = forecast;
  const br = f.burnRate;

  lines.push('');
  lines.push('================================================================================');
  lines.push(' KESTREL AGENT USAGE RADAR — Budget & Burn-Rate Forecast');
  lines.push('================================================================================');
  lines.push(` Date (UTC)    : ${f.asOfDate} (Day ${f.dayOfMonth}/${f.daysInMonth}, ${f.remainingDaysAfterToday}d left in ${f.month})`);
  lines.push(` Spend Basis   : ${f.spendBasis === 'recorded_only' ? 'Direct Recorded API Spend Only (--recorded-only)' : 'Known Spend (Recorded API + API-Equivalent Token Estimates)'}`);
  lines.push(` Burn Rate     : $${br.dailyBurnDisplayUsd.toFixed(2)}/day (${br.effectiveWindowDays}d window: ${br.windowStart} -> ${f.asOfDate}, ${br.activeDaysInWindow} active day${br.activeDaysInWindow === 1 ? '' : 's'})`);

  if (f.monthly) {
    const m = f.monthly;
    lines.push('--------------------------------------------------------------------------------');
    lines.push(` MONTHLY BUDGET : $${m.budgetUsd.toFixed(2)} (implied $${m.impliedDailyBudgetUsd.toFixed(2)}/day)`);
    lines.push(`   MTD Spend    : $${m.mtdSpendUsd.toFixed(2)} (${m.utilizationPct.toFixed(1)}%) | Recorded: $${m.mtdRecordedUsd.toFixed(2)} | Estimated: $${m.mtdEstimatedUsd.toFixed(2)}`);
    lines.push(`   Remaining    : $${m.remainingUsd.toFixed(2)}`);
    lines.push(`   Projected EOM: $${m.projectedMonthEndUsd.toFixed(2)}${m.projectedOverrunUsd > 0 ? ` (+$${m.projectedOverrunUsd.toFixed(2)} projected overrun)` : ''}`);
    if (m.status === 'over_budget') {
      lines.push(`   Status       : OVER BUDGET (crossed $${m.budgetUsd.toFixed(2)} on ${m.exhaustionDate})`);
    } else if (m.willExhaustThisMonth) {
      lines.push(`   Status       : PROJECTED OVERRUN — hits $${m.budgetUsd.toFixed(2)} on ${m.exhaustionDate} (${m.daysUntilExhaustion} day${m.daysUntilExhaustion === 1 ? '' : 's'} left)`);
      lines.push(`   Safe Pace    : <= $${m.safeDailyCapUsd.toFixed(2)}/day to stay within $${m.budgetUsd.toFixed(2)} through ${f.monthEnd}`);
    } else {
      lines.push(`   Status       : ON TRACK (no overrun projected before ${f.monthEnd})`);
    }
  }

  if (f.daily) {
    const d = f.daily;
    lines.push('--------------------------------------------------------------------------------');
    lines.push(` DAILY BUDGET   : $${d.budgetUsd.toFixed(2)} (UTC ${f.asOfDate})`);
    lines.push(`   Today Spend  : $${d.todaySpendUsd.toFixed(2)} (${d.utilizationPct.toFixed(1)}%) | Remaining: $${d.remainingUsd.toFixed(2)}`);
    lines.push(`   Status       : ${d.overBudget ? 'OVER DAILY BUDGET' : d.status.replace(/_/g, ' ').toUpperCase()}`);
  }

  if (f.topTools.length > 0) {
    lines.push('--------------------------------------------------------------------------------');
    lines.push(` TOP BURN DRIVERS (${br.effectiveWindowDays}d window)`);
    for (const t of f.topTools) {
      lines.push(`   [${t.envId}] ${t.toolName.padEnd(32)} $${t.spendUsd.toFixed(2).padStart(8)} ($${t.dailyBurnUsd.toFixed(2)}/d · ${t.sharePct.toFixed(1)}%)`);
    }
  }

  if (f.topModels.length > 0) {
    lines.push(' TOP MODELS');
    for (const m of f.topModels) {
      lines.push(`   ${`${m.vendor}/${m.model}`.padEnd(36)} $${m.spendUsd.toFixed(2).padStart(8)} ($${m.dailyBurnUsd.toFixed(2)}/d · ${m.sharePct.toFixed(1)}%)`);
    }
  }

  lines.push('--------------------------------------------------------------------------------');
  lines.push(` Action        : [${f.recommendation.action.toUpperCase()}] ${f.recommendation.summary}`);
  if (f.trust.mostlyEstimated) {
    lines.push(` Note          : ${f.trust.estimatedSharePct.toFixed(1)}% of MTD spend is API-equivalent token estimate (includes flat-rate subscriptions).`);
    lines.push('                 Pass --recorded-only to forecast direct metered API bills only.');
  } else if (f.spendBasis === 'recorded_only' && f.trust.mtdRecordedUsd === 0 && f.trust.mtdEstimatedUsd > 0) {
    lines.push(` Note          : $0.00 direct recorded API spend observed; $${f.trust.mtdEstimatedUsd.toFixed(2)} of API-equivalent estimated usage excluded by --recorded-only.`);
  }
  if (f.trust.coverageIncomplete) {
    lines.push(' Coverage      : Some local sources have unpriced tokens or undated activity; actual total may be higher.');
  }
  lines.push('================================================================================');
  return lines.join('\n');
}
