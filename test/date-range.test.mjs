import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { createToolAccumulator } from '../src/adapters/_base.mjs';
import { scanCursorAndIdeMatrix } from '../src/adapters/doubao-trae-universal.mjs';
import { validateDateRange, aggregateRecords } from '../src/engine/scan-all.mjs';
import { projectPublicReport, assertZeroPii } from '../src/utils/sanitize.mjs';
import { renderHtmlDashboard, dashboardCsp } from '../src/report/html-dashboard.mjs';

const release = JSON.parse(fs.readFileSync(new URL('../src/pricing/default-prices.json', import.meta.url), 'utf8'));

function sampleRecords() {
  const codex = createToolAccumulator({ toolId: 'codex', toolName: 'OpenAI Codex', category: 'coding_agent' });
  codex.addUsage({ model: 'gpt-5.4', day: '2026-11-28', calls: 1, output: 1_000_000 });
  codex.addUsage({ model: 'gpt-5.4', day: '2026-11-29', calls: 1, uncachedInput: 1_000_000 });
  codex.addUsage({ model: 'gpt-5.4', calls: 1, unsplit: 500 }); // undated usage

  const claude = createToolAccumulator({ toolId: 'claude-code', toolName: 'Claude Code', category: 'coding_agent' });
  claude.addUsage({ model: 'claude-sonnet-4-6', day: '2026-11-30', calls: 1, output: 500_000 });

  const dreamina = createToolAccumulator({
    toolId: 'dreamina-jimeng', toolName: 'Dreamina / Jimeng (AIGC Video & Image)', category: 'aigc_multimedia',
    precision: 'logged_credits', creditUnitLabel: 'credits',
  });
  dreamina.addUsage({ model: 'seedance-2.0', day: '2026-11-29', tasks: 2, credits: 120, creditsKnown: true });
  return [codex.finalize(), claude.finalize(), dreamina.finalize()];
}

test('validateDateRange accepts valid bounds and rejects malformed or inverted dates', () => {
  assert.equal(validateDateRange(null), null);
  assert.equal(validateDateRange({}), null);
  assert.deepEqual(validateDateRange({ from: '2026-11-01', to: '2026-11-30' }), { from: '2026-11-01', to: '2026-11-30' });
  assert.deepEqual(validateDateRange({ from: '2026-11-15' }), { from: '2026-11-15', to: null });

  for (const bad of [
    { from: '2026-02-30' },
    { to: '2026-13-01' },
    { from: '2026/11/01' },
    { from: '2026-11-30', to: '2026-11-01' },
  ]) {
    assert.throws(() => validateDateRange(bad), { code: 'INVALID_DATE_RANGE' });
  }
});

test('aggregateRecords filters by dateRange, populates dailyBreakdown, and preserves cross-layer invariants', () => {
  const records = sampleRecords();

  const windowReport = projectPublicReport(
    aggregateRecords(records, release, release.updatedAt, { from: '2026-11-29', to: '2026-11-29' }),
  );
  assert.deepEqual(windowReport.dateRange, { from: '2026-11-29', to: '2026-11-29' });
  assert.equal(windowReport.summary.totalTokens, 1_000_000);
  assert.equal(windowReport.summary.totalTasks, 2);
  assert.equal(windowReport.summary.hasUndatedUsage, true);
  assert.equal(windowReport.summary.detectedToolCount, 2);
  assert.equal(windowReport.dailySeries.length, 1);
  assert.equal(windowReport.dailySeries[0].day, '2026-11-29');
  assert.equal(windowReport.dailyBreakdown.length, 2);
  assert.equal(windowReport.summary.totalTokens, windowReport.vendors.reduce((s, v) => s + v.totalTokens, 0));
  assert.equal(windowReport.summary.totalTokens, windowReport.models.reduce((s, m) => s + m.totalTokens, 0));
  assert.equal(windowReport.summary.totalTokens, windowReport.tools.reduce((s, t) => s + t.totalTokens, 0));
  assert.ok(assertZeroPii(windowReport));
  assert.deepEqual(projectPublicReport(windowReport), windowReport);

  const emptyReport = projectPublicReport(
    aggregateRecords(records, release, release.updatedAt, { from: '2026-12-10', to: '2026-12-15' }),
  );
  assert.equal(emptyReport.summary.totalTokens, 0);
  assert.equal(emptyReport.summary.detectedToolCount, 0);
  assert.equal(emptyReport.dailyBreakdown.length, 0);
});

test('CLI rejects invalid --from date cleanly with exit code 2', () => {
  const cliPath = path.resolve('bin/agent-radar.mjs');
  const res = spawnSync(process.execPath, [cliPath, 'scan', '--from', '2026-02-30'], {
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(res.status, 2);
  assert.match(res.stderr, /Invalid command or arguments/);
});

test('rendered HTML dashboard includes date controls, progressive credits strip, and strict CSP without inline handlers', () => {
  const report = projectPublicReport(aggregateRecords(sampleRecords(), release));
  const html = renderHtmlDashboard(report, { refreshToken: 'a'.repeat(64) });
  assert.ok(html.includes('id="datePresets"'));
  assert.ok(html.includes('id="dateFrom"'));
  assert.ok(html.includes('id="dateTo"'));
  assert.ok(html.includes('id="creditsBanner"'));
  assert.ok(html.includes('id="fxInfo"'));
  assert.ok(html.includes('credits-head'));
  assert.ok(html.includes('creditsDetail'));
  assert.ok(html.includes('aria-expanded'));
  assert.ok(html.includes('id="radar-refresh"'));
  assert.equal(/\son(?:click|change|input|load)=/i.test(html), false);
  const csp = dashboardCsp(html);
  assert.ok(csp.includes('sha256-'));
  assert.equal(/script-src 'unsafe-inline'/.test(csp), false);
  const embeddedJson = html.match(/<script id="radar-data" type="application\/json">([\s\S]*?)<\/script>/)[1];
  assert.ok(assertZeroPii(embeddedJson));
});

test('Alibaba Qoder and global subscription/local AI tools are detected as activity_only without fabricating tokens', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-eco-'));
  try {
    for (const rel of [
      '.qoder',
      path.join('.codeium', 'windsurf'),
      path.join('.config', 'zed'),
      '.aider',
      path.join('.config', 'amp'),
      '.augment',
      '.junie',
      '.comate',
      '.marscode',
      '.lmstudio',
    ]) {
      fs.mkdirSync(path.join(root, rel), { recursive: true });
    }
    const env = {
      envId: 'host', platform: 'win32', isWsl: false,
      homeDir: root, appData: path.join(root, 'AppData', 'Roaming'),
      localAppData: path.join(root, 'AppData', 'Local'),
    };
    const results = await scanCursorAndIdeMatrix(env);
    for (const id of ['qoder', 'windsurf', 'zed-ai', 'aider', 'amp-code', 'augment-code', 'jetbrains-junie', 'baidu-comate', 'marscode', 'lm-studio']) {
      const rec = results.find((r) => r.toolId === id);
      assert.ok(rec, `expected ${id} presence record`);
      assert.equal(rec.installed, true);
      assert.equal(rec.precision, 'activity_only');
      assert.equal(rec.totalTokens, 0);
      assert.ok(assertZeroPii(rec));
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
