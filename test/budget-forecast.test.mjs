import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { computeBudgetForecast, formatBudgetTerminal } from '../src/budget/forecast.mjs';
import { buildPayload, validateArgs } from '../src/mcp/server.mjs';
import { isFreeMcpTool } from '../src/license/trial-and-buyout.mjs';
import { assertZeroPii } from '../src/utils/sanitize.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(ROOT, 'bin', 'agent-radar.mjs');

function makeReport({ dailySeries = [], dailyBreakdown = [], summary = {} } = {}) {
  return {
    dailySeries,
    dailyBreakdown,
    tools: [],
    models: [],
    vendors: [],
    warnings: [],
    pricingCatalog: { updatedAt: '2026-12-21', modelCount: 40, sourceType: 'builtin' },
    summary: {
      sourceCoverageIncomplete: false,
      hasUndatedUsage: false,
      ...summary,
    },
  };
}

test('monthly forecast predicts exact exhaustion date, runway days, and safe daily cap', () => {
  // 2026-12-21: 10 days left in December (Dec 22..31).
  // MTD = $140 ($70 earlier in Dec + $10/day over last 7 days Dec 15..21).
  // Budget = $200 -> $60 left at $10/day -> hits $200 on 2026-12-27 (6 days left),
  // safe pace to finish Dec within $200 = $6.00/day.
  const dailySeries = [
    { day: '2026-12-01', recordedUsd: 70, estimatedUsd: 0, actualUsd: 70, knownUsd: 70, totalTokens: 700_000 },
    ...['15', '16', '17', '18', '19', '20', '21'].map((d) => ({
      day: `2026-12-${d}`,
      recordedUsd: 10,
      estimatedUsd: 0,
      actualUsd: 10,
      knownUsd: 10,
      totalTokens: 100_000,
    })),
  ];
  const f = computeBudgetForecast(makeReport({ dailySeries }), {
    monthlyBudgetUsd: 200,
    now: '2026-12-21',
  });

  assert.equal(f.monthly.mtdSpendUsd, 140);
  assert.equal(f.monthly.remainingUsd, 60);
  assert.equal(f.burnRate.effectiveWindowDays, 7);
  assert.equal(f.burnRate.dailyBurnDisplayUsd, 10);
  assert.equal(f.monthly.projectedMonthEndUsd, 240);
  assert.equal(f.monthly.projectedOverrunUsd, 40);
  assert.equal(f.monthly.willExhaustThisMonth, true);
  assert.equal(f.monthly.daysUntilExhaustion, 6);
  assert.equal(f.monthly.exhaustionDate, '2026-12-27');
  assert.equal(f.monthly.safeDailyCapUsd, 6);
  assert.equal(f.monthly.status, 'projected_overrun');
  assert.equal(f.recommendation.action, 'downgrade_model');
  assertZeroPii(f);

  const text = formatBudgetTerminal(f);
  assert.match(text, /2026-12-27/);
  assert.match(text, /6 days left/);
  assert.match(text, /<= \$6\.00\/day/);
});

test('already-exceeded monthly budget reports exact crossing date and over_budget action', () => {
  const dailySeries = [
    { day: '2026-12-02', recordedUsd: 90, estimatedUsd: 0, actualUsd: 90, knownUsd: 90 },
    { day: '2026-12-10', recordedUsd: 130, estimatedUsd: 0, actualUsd: 130, knownUsd: 130 },
    { day: '2026-12-21', recordedUsd: 15, estimatedUsd: 0, actualUsd: 15, knownUsd: 15 },
  ];
  const f = computeBudgetForecast(makeReport({ dailySeries }), {
    monthlyBudgetUsd: 200,
    now: '2026-12-21',
  });
  assert.equal(f.monthly.status, 'over_budget');
  assert.equal(f.monthly.daysUntilExhaustion, 0);
  assert.equal(f.monthly.exhaustionDate, '2026-12-10');
  assert.equal(f.monthly.remainingUsd, -35);
  assert.equal(f.recommendation.action, 'over_budget');
});

test('new user with only 2 days of history uses 2-day observed denominator instead of diluting by 7', () => {
  const dailySeries = [
    { day: '2026-12-20', recordedUsd: 15, estimatedUsd: 0, actualUsd: 15, knownUsd: 15 },
    { day: '2026-12-21', recordedUsd: 15, estimatedUsd: 0, actualUsd: 15, knownUsd: 15 },
  ];
  const f = computeBudgetForecast(makeReport({ dailySeries }), {
    monthlyBudgetUsd: 100,
    now: '2026-12-21',
  });
  assert.equal(f.burnRate.effectiveWindowDays, 2);
  assert.equal(f.burnRate.dailyBurnDisplayUsd, 15);
  assert.equal(f.monthly.willExhaustThisMonth, true);
  assert.equal(f.monthly.daysUntilExhaustion, 5);
  assert.equal(f.monthly.exhaustionDate, '2026-12-26');
});

test('cross-month trailing window and leap-year February compute accurate daysInMonth and burn rate', () => {
  // Leap year 2028-02-02: 29 days in Feb, 27 days remaining after Feb 2.
  const dailySeries = [
    { day: '2028-01-27', recordedUsd: 2, estimatedUsd: 0, actualUsd: 2, knownUsd: 2 },
    { day: '2028-01-28', recordedUsd: 2, estimatedUsd: 0, actualUsd: 2, knownUsd: 2 },
    { day: '2028-01-29', recordedUsd: 2, estimatedUsd: 0, actualUsd: 2, knownUsd: 2 },
    { day: '2028-01-30', recordedUsd: 2, estimatedUsd: 0, actualUsd: 2, knownUsd: 2 },
    { day: '2028-01-31', recordedUsd: 2, estimatedUsd: 0, actualUsd: 2, knownUsd: 2 },
    { day: '2028-02-01', recordedUsd: 2, estimatedUsd: 0, actualUsd: 2, knownUsd: 2 },
    { day: '2028-02-02', recordedUsd: 2, estimatedUsd: 0, actualUsd: 2, knownUsd: 2 },
  ];
  const f = computeBudgetForecast(makeReport({ dailySeries }), {
    monthlyBudgetUsd: 200,
    now: '2028-02-02',
  });
  assert.equal(f.daysInMonth, 29);
  assert.equal(f.remainingDaysAfterToday, 27);
  assert.equal(f.monthly.mtdSpendUsd, 4);
  assert.equal(f.burnRate.dailyBurnDisplayUsd, 2);
  assert.equal(f.monthly.projectedMonthEndUsd, 58);
  assert.equal(f.monthly.willExhaustThisMonth, false);
  assert.equal(f.monthly.exhaustionDate, null);
  assert.equal(f.monthly.status, 'on_track');
  assert.equal(f.recommendation.action, 'ok');
});

test('recorded vs estimated honesty warning fires on mostly-estimated spend and --recorded-only isolates direct bills', () => {
  const dailySeries = [
    { day: '2026-12-15', recordedUsd: 0.14, estimatedUsd: 199.86, actualUsd: 200, knownUsd: 200 },
  ];
  const report = makeReport({ dailySeries });

  const known = computeBudgetForecast(report, { monthlyBudgetUsd: 250, now: '2026-12-21' });
  assert.equal(known.trust.mostlyEstimated, true);
  assert.equal(known.trust.mtdRecordedUsd, 0.14);
  assert.equal(known.trust.mtdEstimatedUsd, 199.86);
  const text = formatBudgetTerminal(known);
  assert.match(text, /--recorded-only/);
  assert.match(text, /API-equivalent token estimate/);

  const recOnly = computeBudgetForecast(report, {
    monthlyBudgetUsd: 250,
    recordedOnly: true,
    now: '2026-12-21',
  });
  assert.equal(recOnly.spendBasis, 'recorded_only');
  assert.equal(recOnly.monthly.mtdSpendUsd, 0.14);
  assert.equal(recOnly.monthly.willExhaustThisMonth, false);
  assert.equal(recOnly.trust.mostlyEstimated, false);
});

test('topTools and topModels rank the highest burn drivers inside the active window', () => {
  const dailySeries = [
    { day: '2026-12-20', recordedUsd: 25, estimatedUsd: 0, actualUsd: 25, knownUsd: 25 },
    { day: '2026-12-21', recordedUsd: 15, estimatedUsd: 0, actualUsd: 15, knownUsd: 15 },
  ];
  const dailyBreakdown = [
    { day: '2026-12-01', envId: 'host', toolId: 'old', toolName: 'Old Agent', vendor: 'OpenAI', matchedId: 'gpt-old', recordedUsd: 500, estimatedUsd: 0, actualUsd: 500, totalTokens: 5_000_000 },
    { day: '2026-12-20', envId: 'host', toolId: 'claude', toolName: 'Claude Code', vendor: 'Anthropic', matchedId: 'claude-sonnet', recordedUsd: 20, estimatedUsd: 0, actualUsd: 20, totalTokens: 200_000 },
    { day: '2026-12-20', envId: 'wsl', toolId: 'codex', toolName: 'Codex CLI', vendor: 'OpenAI', matchedId: 'gpt-codex', recordedUsd: 5, estimatedUsd: 0, actualUsd: 5, totalTokens: 50_000 },
    { day: '2026-12-21', envId: 'host', toolId: 'claude', toolName: 'Claude Code', vendor: 'Anthropic', matchedId: 'claude-sonnet', recordedUsd: 15, estimatedUsd: 0, actualUsd: 15, totalTokens: 150_000 },
  ];
  const f = computeBudgetForecast(makeReport({ dailySeries, dailyBreakdown }), {
    monthlyBudgetUsd: 100,
    now: '2026-12-21',
  });
  assert.equal(f.topTools[0].toolName, 'Claude Code');
  assert.equal(f.topTools[0].spendUsd, 35);
  assert.equal(f.topTools[0].sharePct, 87.5);
  assert.equal(f.topModels[0].model, 'claude-sonnet');
  assert.equal(f.topTools.some((t) => t.toolName === 'Old Agent'), false, 'out-of-window rows must not skew window drivers');
});

test('MCP forecast_monthly_budget and upgraded check_daily_token_budget preserve compatibility and return guard fields', () => {
  const dailySeries = [
    { day: '2026-12-15', recordedUsd: 15, estimatedUsd: 0, actualUsd: 15, knownUsd: 15 },
    { day: '2026-12-21', recordedUsd: 17, estimatedUsd: 0, actualUsd: 17, knownUsd: 17 },
  ];
  const report = makeReport({ dailySeries });

  const dailyRes = buildPayload('check_daily_token_budget', { dailyBudgetUsd: 20 }, report, '2026-12-21');
  assert.equal(dailyRes.date, '2026-12-21');
  assert.equal(dailyRes.todayKnownUsd, 17);
  assert.equal(dailyRes.remainingDailyUsd, 3);
  assert.equal(dailyRes.dailyUtilizationPct, 85);
  assert.equal(dailyRes.overBudget, false);
  assert.equal(dailyRes.recommendation, 'downgrade_model');
  assert.equal(dailyRes.monthlyForecast, undefined);

  const monthlyRes = buildPayload('forecast_monthly_budget', { monthlyBudgetUsd: 100, dailyBudgetUsd: 20 }, report, '2026-12-21');
  assert.equal(monthlyRes.monthly.budgetUsd, 100);
  assert.equal(monthlyRes.daily.todaySpendUsd, 17);
  assertZeroPii(monthlyRes);

  // Free vs Pro tier boundary: daily guard is free, monthly forecast stays Pro.
  assert.equal(isFreeMcpTool('check_daily_token_budget'), true);
  assert.equal(isFreeMcpTool('forecast_monthly_budget'), false);

  assert.equal(validateArgs('forecast_monthly_budget', { monthlyBudgetUsd: 200 }), true);
  assert.equal(validateArgs('forecast_monthly_budget', {}), false);
  assert.equal(validateArgs('forecast_monthly_budget', { monthlyBudgetUsd: -10 }), false);
  assert.equal(validateArgs('forecast_monthly_budget', { monthlyBudgetUsd: 100, windowDays: 0 }), false);
  assert.equal(validateArgs('forecast_monthly_budget', { monthlyBudgetUsd: 100, windowDays: 32 }), false);
  assert.equal(validateArgs('check_daily_token_budget', { dailyBudgetUsd: 20 }), true);
  assert.equal(validateArgs('check_daily_token_budget', { dailyBudgetUsd: 20, monthlyBudgetUsd: 200 }), false);
  assert.equal(validateArgs('check_daily_token_budget', { dailyBudgetUsd: 20, windowDays: 7 }), false);
});

test('MCP serverInfo version matches package.json instead of hardcoding a stale version', () => {
  const serverSrc = fs.readFileSync(path.join(ROOT, 'src', 'mcp', 'server.mjs'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const declared = serverSrc.match(/version:\s*'([^']+)'/);
  assert.ok(declared, 'serverInfo must declare a version');
  assert.equal(declared[1], pkg.version);
});

test('CLI budget rejects missing or invalid budget flags cleanly with exit code 2 without crashing', () => {
  const missing = spawnSync(process.execPath, [BIN, 'budget'], { encoding: 'utf8', windowsHide: true });
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /--monthly <USD>/);

  const neg = spawnSync(process.execPath, [BIN, 'budget', '--monthly', '-50'], { encoding: 'utf8', windowsHide: true });
  assert.equal(neg.status, 2);

  const badWin = spawnSync(process.execPath, [BIN, 'budget', '--monthly', '100', '--window', '45'], { encoding: 'utf8', windowsHide: true });
  assert.equal(badWin.status, 2);

  const help = spawnSync(process.execPath, [BIN, 'help'], { encoding: 'utf8', windowsHide: true });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /agent-radar budget --monthly <USD>/);
});

test('invalid inputs to computeBudgetForecast throw typed validation errors', () => {
  const report = makeReport();
  assert.throws(() => computeBudgetForecast(report, {}), /BUDGET_REQUIRED/);
  assert.throws(() => computeBudgetForecast(report, { monthlyBudgetUsd: 0 }), /INVALID_BUDGET/);
  assert.throws(() => computeBudgetForecast(report, { dailyBudgetUsd: -1 }), /INVALID_BUDGET/);
  assert.throws(() => computeBudgetForecast(report, { monthlyBudgetUsd: 100, windowDays: 0 }), /INVALID_WINDOW/);
  assert.throws(() => computeBudgetForecast(report, { monthlyBudgetUsd: 100, windowDays: 99 }), /INVALID_WINDOW/);
});
