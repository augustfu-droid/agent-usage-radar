import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  FREE_EXPORT_DAYS,
  clampFreeExportRange,
  freeExportNote,
  BUYOUT_CHECKOUT_GLOBAL,
} from '../src/license/trial-and-buyout.mjs';

/** The product had exactly one price for every surface: `scan` printed and
 * everything else returned an upgrade notice. A user had to pay $14.90 before
 * they could find out whether the numbers meant anything, which is the wrong
 * order of operations. These tests pin the free tier as a real capability, so
 * a later refactor cannot quietly put the export back behind the wall.
 */

const NOW = Date.UTC(2026, 11, 21, 12, 0, 0);

test('the window is the last N days inclusive of today', () => {
  const { range, clamped } = clampFreeExportRange(null, NOW);
  assert.equal(range.to, '2026-12-21');
  // 7 days ending today is the 15th, not the 14th: an inclusive window that
  // said 7 but returned 6 is the kind of off-by-one a user notices.
  assert.equal(range.from, '2026-12-15');
  assert.equal(clamped, true);
});

test('a request reaching further back is clamped from, and says so', () => {
  const { range, clamped } = clampFreeExportRange({ from: '2026-01-01', to: '2026-12-21' }, NOW);
  assert.equal(range.from, '2026-12-15');
  assert.equal(range.to, '2026-12-21');
  assert.equal(clamped, true);
});

test('a request already inside the window is left exactly alone', () => {
  const asked = { from: '2026-12-18', to: '2026-12-20' };
  const { range, clamped } = clampFreeExportRange(asked, NOW);
  assert.deepEqual(range, asked, 'honouring the user range is not a privilege of Pro');
  assert.equal(clamped, false);
});

test('a future-only range never produces an inverted window', () => {
  // The user asks for next week. Clamping `to` to today while leaving `from`
  // in the future would make from > to, and the scan would reject the range as
  // invalid — a confusing failure for a request that is merely unavailable.
  const { range } = clampFreeExportRange({ from: '2026-12-25', to: '2026-12-31' }, NOW);
  assert.ok(range.from <= range.to, `inverted window ${range.from}..${range.to}`);
  assert.equal(range.to, '2026-12-21');
});

test('the clamp is 7 days even when the user asks for exactly 8', () => {
  const { range, clamped } = clampFreeExportRange({ from: '2026-12-14', to: '2026-12-21' }, NOW);
  assert.equal(range.from, '2026-12-15');
  assert.equal(clamped, true);
  // Boundary check on the other side: 7 days starting today is not clamped
  // back out of range.
  const inside = clampFreeExportRange({ from: '2026-12-15', to: '2026-12-21' }, NOW);
  assert.equal(inside.clamped, false);
});

test('the note names the window, the price and the checkout', () => {
  const note = freeExportNote({ from: '2026-12-15', to: '2026-12-21' });
  assert.match(note, /last 7 days/);
  assert.match(note, /2026-12-15 to 2026-12-21/);
  assert.match(note, /\$14\.90/);
  assert.ok(note.includes(BUYOUT_CHECKOUT_GLOBAL));
});

test('the CLI wires the clamp only for the free path', () => {
  const src = fs.readFileSync(new URL('../bin/main.mjs', import.meta.url), 'utf8');
  // The clamp must be conditional on not being licensed: a paying customer who
  // is silently limited to a week would be a billing dispute, not a nicety.
  assert.match(src, /freeExport && !needPro\(\)/, 'the clamp must not apply to a licensed install');
  assert.match(src, /const freeExport = command === 'json'/);
  // And the note must be printed with the export, not instead of it.
  assert.match(src, /console\.error\(freeExportNote\(effectiveRange\)\)/);
});

test('the mcp command is never gated at the process door', () => {
  // The server decides per tool. Gating the process meant the free budget check
  // was unreachable: `npx agent-usage-radar mcp` printed an upgrade notice and
  // exited 2 before a single JSON-RPC line was read, so the one free tool was
  // free only in the source, never on a user's machine.
  const src = fs.readFileSync(new URL('../bin/main.mjs', import.meta.url), 'utf8');
  const branch = src.match(/case 'mcp':([\s\S]*?)break;/);
  assert.ok(branch, 'the mcp case must exist');
  assert.doesNotMatch(branch[1], /requirePro\(\)/, 'the mcp process must not require Pro');
  assert.match(branch[1], /await startMcpServer\(\)/);
});

test('FREE_EXPORT_DAYS stays a positive whole week', () => {
  // A zero or fractional window would silently export nothing, or throw in the
  // Date arithmetic. Both fail closed on the user's side of the screen.
  assert.equal(Number.isSafeInteger(FREE_EXPORT_DAYS), true);
  assert.ok(FREE_EXPORT_DAYS >= 1);
});
