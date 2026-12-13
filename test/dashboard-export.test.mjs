import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { renderHtmlDashboard } from '../src/report/html-dashboard.mjs';

const page = renderHtmlDashboard({ generatedAt: '2024-03-01T01:00:00Z' }, { customThemes: [] });
function excerpt(start, end) {
  const a = page.indexOf(start);
  const b = page.indexOf(end, a + start.length);
  assert(a >= 0 && b > a, 'Expected code in generated dashboard: ' + start);
  return page.slice(a, b);
}
test('offline date presets anchor to the exported report, including leap day', () => {
  const code = excerpt('function addDaysIso(', 'function roundNum(');
  const context = vm.createContext({ REPORT: { generatedAt: '2024-03-01T01:00:00Z' } });
  vm.runInContext(code, context);
  for (const [preset, from] of [['today', '2024-03-01'], ['month', '2024-03-01'], ['7d', '2024-02-24'], ['30d', '2024-02-01']]) {
    assert.deepEqual({ ...context.presetBounds(preset) }, { from, to: '2024-03-01' });
  }
  context.REPORT.generatedAt = '2025-01-01T01:00:00Z';
  assert.equal(context.presetBounds('7d').from, '2024-12-26');
});
test('compact credit labels retain the name and hide the parenthetical suffix', () => {
  const context = vm.createContext({});
  vm.runInContext(excerpt('function shortToolLabel(', 'function coverageText('), context);
  assert.equal(context.shortToolLabel({ toolName: 'Dreamina (Studio)' }), 'Dreamina');
  assert.equal(context.shortToolLabel({ toolName: 'Example' }), 'Example');
});
test('the exported dashboard accepts supported theme values', () => {
  const context = vm.createContext({});
  vm.runInContext(excerpt('var SAFE_COLOR =', 'var SAFE_FX ='), context);
  assert(context.SAFE_COLOR.test('rgba(44, 88, 132, 0.5)'));
  assert(context.SAFE_COLOR.test('rgb(26,32,40)'));
  assert(context.SAFE_RADIUS.test('12px'));
  assert(!context.SAFE_RADIUS.test('1em'));
});
