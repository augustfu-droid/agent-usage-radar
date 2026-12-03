import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { validateThemePack, loadLocalThemePacks } from '../src/themes/theme-packs.mjs';
import { renderHtmlDashboard, dashboardCsp } from '../src/report/html-dashboard.mjs';
import { assertZeroPii } from '../src/utils/sanitize.mjs';

test('validateThemePack accepts valid theme packs and rejects CSS injection or built-in overrides', () => {
  const sample = JSON.parse(fs.readFileSync(new URL('../themes/neon-eva-01.radar-theme.json', import.meta.url), 'utf8'));
  const valid = validateThemePack(sample);
  assert.ok(valid);
  assert.equal(valid.id, 'neon-eva-01');
  assert.equal(valid.fx, 'scanlines');

  // Reject built-in ID collision
  assert.equal(validateThemePack({ ...sample, id: 'dark' }), null);
  assert.equal(validateThemePack({ ...sample, id: 'auto' }), null);
  assert.equal(validateThemePack({ ...sample, id: 'light' }), null);
  // Reject CSS injection / external URLs
  assert.equal(validateThemePack({ ...sample, vars: { ...sample.vars, '--bg': 'url(https://evil.invalid/x.png)' } }), null);
  assert.equal(validateThemePack({ ...sample, vars: { ...sample.vars, '--text': '#fff; background: red' } }), null);
  assert.equal(validateThemePack({ ...sample, vars: { ...sample.vars, '--radius': '10px; expression(alert(1))' } }), null);
});

test('loadLocalThemePacks reads valid packs and skips malformed or unsafe files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-themes-'));
  try {
    const sample = fs.readFileSync(new URL('../themes/neon-eva-01.radar-theme.json', import.meta.url), 'utf8');
    fs.writeFileSync(path.join(dir, 'neon-eva-01.radar-theme.json'), sample, 'utf8');
    fs.writeFileSync(path.join(dir, 'broken.json'), '{not-json', 'utf8');
    fs.writeFileSync(path.join(dir, 'evil.json'), JSON.stringify({
      schema: 'agent-radar-theme-v1', id: 'evil-pack', name: 'Evil',
      vars: { '--bg': 'url(https://evil.invalid/a)', '--card': '#111', '--text': '#fff' },
    }), 'utf8');
    const loaded = loadLocalThemePacks(dir);
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0].id, 'neon-eva-01');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('dashboard embeds auto/dark/light themes and custom theme pack import/export with strict CSP', () => {
  const sample = JSON.parse(fs.readFileSync(new URL('../themes/neon-eva-01.radar-theme.json', import.meta.url), 'utf8'));
  const html = renderHtmlDashboard(
    { generatedAt: '2026-12-03T12:00:00.000Z', summary: { totalTokens: 1000 } },
    { refreshToken: 'b'.repeat(64), customThemes: [sample] },
  );
  for (const needle of [
    'data-theme="auto"',
    'prefers-color-scheme: light',
    'data-theme="light"',
    'id="themeFab"',
    'id="themeDrawer"',
    'id="themeImportBtn"',
    'id="themeExportBtn"',
    'neon-eva-01',
  ]) {
    assert.ok(html.includes(needle), `expected dashboard HTML to contain ${needle}`);
  }
  assert.equal(/\son(?:click|change|input|load)=/i.test(html), false);
  const csp = dashboardCsp(html);
  assert.ok(csp.includes('sha256-'));
  assert.equal(/script-src 'unsafe-inline'/.test(csp), false);
  const themesJson = html.match(/<script id="radar-themes" type="application\/json">([\s\S]*?)<\/script>/)[1];
  assert.ok(assertZeroPii(themesJson));
});
