import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

/** The README badge said 105/105 while the suite was 122. A number a reader can
 * verify by running `npm test` must not be maintained by hand: it drifts every
 * time a test is added, and the drift is invisible because nobody re-reads a
 * badge.
 *
 * This counts `test(...)` declarations instead of running the suite, because
 * node:test refuses to run a runner inside a runner ("run() is being called
 * recursively ... skipping running files") — the nested run reports zero tests,
 * which would have made this assertion pass vacuously.
 *
 * One WSL fixture is skipped off Windows, so the badge may understate the total
 * by exactly that amount; it may never overstate, and the total must match.
 */
const declaredTests = () => {
  const files = fs.readdirSync(path.join(root, 'test'))
    .filter((f) => f.endsWith('.test.mjs') && f !== 'readme-badge-accuracy.test.mjs');
  let count = 0;
  for (const f of files) {
    const src = fs.readFileSync(path.join(root, 'test', f), 'utf8');
    // `test('...'` at the start of a statement, and `t.test(` inside a suite.
    count += (src.match(/^\s*(?:await\s+)?(?:test|t\.test)\(/gm) ?? []).length;
  }
  return count;
};

test('the README test badge matches the suite it points at', () => {
  const badge = read('README.md').match(/badge\/tests-(\d+)%2F(\d+)%20passing/);
  assert.ok(badge, 'README must carry a tests badge');
  const shownPass = Number(badge[1]);
  const shownTotal = Number(badge[2]);
  const total = declaredTests();
  assert.ok(total > 50, `expected a real suite, counted ${total}`);
  assert.equal(shownTotal, total, `badge says .../${shownTotal}, test files declare ${total}`);
  assert.ok(shownPass <= shownTotal, 'badge cannot claim more passing than total');
  // At most the platform-skipped WSL fixture may be missing from the numerator.
  assert.ok(shownTotal - shownPass <= 1,
    `badge says ${shownPass}/${shownTotal}; only platform skips may reduce the numerator`);
});
