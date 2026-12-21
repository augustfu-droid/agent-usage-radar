import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createLicenseManager, TRIAL_DAYS, BUILTIN_PUBLIC_KEY_PEM } from '../src/license/trial-and-buyout.mjs';

const FP = 'ar-0123456789abcdef';

/** A user who only asks "is this installed?" must not lose trial days.
 *
 * `status` is the first command anyone runs, and it used to call
 * loadOrInitLicenseState(), which writes license.json and starts the 14-day
 * clock. Check now, evaluate next week, and the trial is already half gone
 * without a single Pro command ever having run.
 */
const withManager = (fn) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-status-'));
  const now = Date.UTC(2026, 11, 21, 0, 0, 0);
  try {
    return fn(createLicenseManager({ stateDir: dir, fingerprint: FP, trustedPublicKeyPem: BUILTIN_PUBLIC_KEY_PEM, clock: () => now }), dir, now);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

test('peekStatus starts nothing: no files, no clock', () => withManager((manager, dir) => {
  const s = manager.peekStatus();
  assert.equal(s.tier, 'pro_trial');
  assert.equal(s.active, true);
  assert.equal(s.daysRemaining, TRIAL_DAYS);
  assert.equal(s.code, 'TRIAL_NOT_STARTED');
  assert.equal(s.trialStartedAt, null);
  assert.deepEqual(fs.readdirSync(dir), []);
}));

test('peekStatus is idempotent — checking twice still leaves 14 days', () => withManager((manager, dir) => {
  for (let i = 0; i < 5; i += 1) assert.equal(manager.peekStatus().daysRemaining, TRIAL_DAYS);
  assert.deepEqual(fs.readdirSync(dir), []);
}));

test('only getStatus creates state, and then peek reports the real clock', () => withManager((manager, dir) => {
  const started = manager.getStatus();
  assert.equal(started.code, 'TRIAL_ACTIVE');
  assert.ok(started.trialStartedAt);
  assert.ok(fs.existsSync(path.join(dir, 'license.json')));
  const peeked = manager.peekStatus();
  assert.equal(peeked.code, 'TRIAL_ACTIVE');
  assert.equal(peeked.trialStartedAt, started.trialStartedAt);
}));

test('peekStatus still honours an expired trial instead of reviving it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-status-'));
  try {
    let now = Date.UTC(2026, 11, 1, 0, 0, 0);
    const manager = createLicenseManager({ stateDir: dir, fingerprint: FP, trustedPublicKeyPem: BUILTIN_PUBLIC_KEY_PEM, clock: () => now });
    manager.getStatus();
    now += (TRIAL_DAYS + 1) * 86400_000;
    assert.equal(manager.peekStatus().code, 'TRIAL_ENDED');
    assert.equal(manager.peekStatus().active, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the CLI wires status to the probe and the Pro guard to the initializer', async () => {
  // A subprocess test cannot isolate the state directory here: the manager
  // resolves the trial from os.userInfo().homedir, which macOS does not let an
  // env var override. Guard the wiring in source instead, plus the semantic
  // proof above that the two functions differ.
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../bin/main.mjs', import.meta.url), 'utf8');
  assert.match(src, /case 'status':[\s\S]{0,400}?publicLicenseStatus\(peekLicenseState\(\)\)/,
    'status must use the read-only probe');
  assert.doesNotMatch(src, /case 'status':[\s\S]{0,400}?loadOrInitLicenseState\(\)/,
    'status must never initialize the trial');
  assert.match(src, /const needPro = \(\) => Boolean\(loadOrInitLicenseState\(\)\.active\)/,
    'the Pro gate must keep using the initializer so the trial still starts on real use');
  // scan is free forever, so the free path must not be able to start the clock
  // either. Every other license read in the CLI is presentational.
  for (const [, call] of src.matchAll(/scanClosingNote\((\w+)\(/g)) {
    assert.equal(call, 'peekLicenseState', 'the closing note must read the probe');
  }
  for (const [, call] of src.matchAll(/trialReminder\((\w+)\(/g)) {
    assert.equal(call, 'peekLicenseState', 'the trial reminder must read the probe');
  }
  const engine = readFileSync(new URL('../src/engine/scan-all.mjs', import.meta.url), 'utf8');
  assert.match(engine, /publicLicenseStatus\(peekLicenseState\(\)\)/,
    'the scan engine must not start the trial for a free scan');
  assert.doesNotMatch(engine, /loadOrInitLicenseState/,
    'the scan engine must have no way to initialize an entitlement');
});

test('running status twice leaves the state directory byte-identical', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-status-store-'));
  try {
    const manager = createLicenseManager({ stateDir: dir, fingerprint: FP, trustedPublicKeyPem: BUILTIN_PUBLIC_KEY_PEM });
    manager.getStatus();
    const file = path.join(dir, 'license.json');
    const before = fs.readFileSync(file, 'utf8');
    const seen = [manager.peekStatus(), manager.peekStatus()];
    assert.equal(fs.readFileSync(file, 'utf8'), before, 'peek must not advance lastSeenAt');
    assert.equal(seen[0].trialStartedAt, seen[1].trialStartedAt);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
