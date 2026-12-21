import test from 'node:test';
import assert from 'node:assert/strict';
import { scanClosingNote, BUYOUT_CHECKOUT_GLOBAL } from '../src/license/trial-and-buyout.mjs';

test('trial note names the money found and the days left', () => {
  const note = scanClosingNote({ tier: 'pro_trial', active: true, daysRemaining: 3 }, 87.456);
  assert.match(note, /Found \$87\.46 of known spend/);
  assert.match(note, /3 days left/);
});

test('singular day wording on the final day', () => {
  const note = scanClosingNote({ tier: 'pro_trial', active: true, daysRemaining: 1 }, 5);
  assert.match(note, /1 day left/);
  assert.doesNotMatch(note, /1 days left/);
});

test('trial and community get different feature framing', () => {
  const trial = scanClosingNote({ tier: 'pro_trial', active: true, daysRemaining: 5 }, 10);
  const free = scanClosingNote({ tier: 'community_free', active: false }, 10);
  // During the trial the note must name the exact command to run now, because a
  // trial only converts if the user actually touches a Pro feature.
  assert.match(trial, /agent-usage-radar html/);
  assert.match(trial, /agent-usage-radar json/);
  // Community gets the dashboard sold to it, because that is still Pro only...
  assert.doesNotMatch(free, /agent-usage-radar html/);
  // ...but it must be told what already works. A free tier that only lists
  // locked features reads as "this product is useless to me", which is how a
  // free install gets uninstalled instead of upgraded.
  assert.match(free, /agent-usage-radar json/, 'the free export must be named, it is real');
  assert.match(free, /agent-usage-radar mcp/, 'the free MCP budget check must be named');
  assert.doesNotMatch(free, /Not yet unlocked/, 'the old all-locked wording is gone');
});

test('a paid license is never sold to again', () => {
  assert.equal(scanClosingNote({ tier: 'pro_licensed', active: true }, 99), null);
});

test('a null status yields nothing rather than throwing', () => {
  assert.equal(scanClosingNote(null, 5), null);
});

test('zero or non-finite spend never renders a broken sentence', () => {
  for (const usd of [0, NaN, Infinity, -1, undefined, 'abc']) {
    const note = scanClosingNote({ tier: 'community_free' }, usd);
    // Only the opening line may carry the amount, so check that line: the price
    // further down legitimately starts with `$`.
    const firstLine = note.split('\n')[0];
    assert.match(firstLine, /^Scan complete\./);
    assert.doesNotMatch(firstLine, /your of|NaN|Infinity|undefined|\$/);
  }
});

test('every note carries the checkout url and the price', () => {
  for (const status of [
    { tier: 'pro_trial', active: true, daysRemaining: 7 },
    { tier: 'community_free', active: false },
  ]) {
    const note = scanClosingNote(status, 42);
    assert.ok(note.includes(BUYOUT_CHECKOUT_GLOBAL));
    assert.match(note, /\$14\.90/);
  }
});

test('scan output ends with the note instead of a bare row of equals', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../bin/main.mjs', import.meta.url), 'utf8');
  // The closing note has to be the last thing printed, and it must be gated on
  // the function rather than inlined, so license state stays in one module.
  // It reads the probe, not the initializer: ending a free scan (or even a
  // refused Pro command) must never be what starts the trial clock.
  assert.match(src, /const closing = scanClosingNote\(peekLicenseState\(\), s\.totalActualUsd\)/);
  assert.match(src, /if \(closing\) console\.log\(closing/);
});
