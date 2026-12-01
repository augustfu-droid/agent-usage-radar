import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { createToolAccumulator } from '../src/adapters/_base.mjs';
import { aggregateRecords } from '../src/engine/scan-all.mjs';
import { projectPublicReport } from '../src/utils/sanitize.mjs';

const release = JSON.parse(fs.readFileSync(new URL('../src/pricing/default-prices.json', import.meta.url), 'utf8'));
const fixtureDay = '2026-11-28';
const later = '2026-11-29';

test('report values dated model usage and retains record, coverage and unit boundaries', () => {
  const coding = createToolAccumulator({ toolId: 'codex', toolName: 'OpenAI Codex', category: 'coding_agent' });
  coding.addUsage({ model: 'gpt-5.4', day: fixtureDay, calls: 1, output: 1_000_000 });
  coding.addUsage({ model: 'gpt-5.4', day: fixtureDay, calls: 1, uncachedInput: 1_000_000, usdCost: 0 });
  coding.addUsage({ model: 'gpt-5.4', day: later, calls: 1, cacheRead: 1_000_000, cacheWrite: 1_000_000 });
  coding.addUsage({ model: 'fixture_private_model_name', calls: 1, unsplit: 500 });

  const dreamina = createToolAccumulator({
    toolId: 'dreamina-jimeng', toolName: 'Dreamina', precision: 'logged_credits', creditUnitLabel: 'Dreamina credits',
  });
  dreamina.addUsage({ model: 'seedance-2.0', day: later, tasks: 1, credits: 100, creditsKnown: true });
  dreamina.addUsage({ model: 'seedance-2.0', day: later, tasks: 1, creditsUnknown: true });

  const minimax = createToolAccumulator({
    toolId: 'minimax-hailuo', toolName: 'MiniMax', precision: 'logged_credits', creditUnitLabel: 'Hailuo credits',
  });
  minimax.addUsage({ model: 'minimax-h3', day: later, tasks: 1, credits: 7, creditsKnown: true, usdCost: 2 });

  const report = projectPublicReport(aggregateRecords([coding.finalize(), dreamina.finalize(), minimax.finalize()], release));
  assert.equal(report.summary.totalTokens, 4_000_500);
  assert.equal(report.summary.totalRecordedUsd, 2);
  assert.equal(report.summary.totalEstimatedUsd, 15.25);
  assert.equal(report.summary.unpricedTokens, 1_000_500);
  assert.equal(report.summary.directCostCount, 2);
  assert.equal(report.summary.cacheHitRatioPct, 33.3);
  assert.equal(report.summary.hasUndatedUsage, true);
  assert.equal(report.summary.totalCreditsUsed, null);
  assert.deepEqual(report.summary.creditsByTool.map((c) => [c.toolId, c.creditsUsed, c.unpricedCredits, c.unknownCreditCount]), [
    ['dreamina-jimeng', 100, 100, 1],
    ['minimax-hailuo', 7, 0, 0],
  ]);
  assert.equal(report.dailySeries[0].approxUsd, 15);
  assert.equal(report.dailySeries[1].approxUsd, null);
  assert.equal(report.dailySeries[1].knownUsd, 2.25);
  assert.equal(report.summary.totalTokens, report.vendors.reduce((sum, row) => sum + row.totalTokens, 0));
  assert.equal(report.summary.totalTokens, report.models.reduce((sum, row) => sum + row.totalTokens, 0));
  assert.ok(!JSON.stringify(report).includes('fixture_private_model_name'));
  assert.deepEqual(projectPublicReport(report), report);
});
