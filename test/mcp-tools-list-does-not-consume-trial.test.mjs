import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createLicenseManager, TRIAL_DAYS, BUILTIN_PUBLIC_KEY_PEM } from '../src/license/trial-and-buyout.mjs';

/** `tools/list` is the MCP handshake, not a decision to use the product.
 *
 * Every MCP client calls it when a session opens — Claude Desktop, Cursor,
 * Codex and WorkBuddy all list tools on connect, and some reconnect on every
 * launch. The door answered it through `loadOrInitLicenseState()`, which writes
 * license.json and starts the 14-day clock, so a user who only added the server
 * to their config could burn the whole trial without ever calling a tool.
 *
 * `peekLicenseState()` is the read-only probe written for exactly this case: its
 * own comment says it "never starts the trial clock". These tests first prove
 * the two functions differ in that one way, then pin the MCP door to the probe.
 */

const withManager = (fn) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-mcp-list-'));
  const now = Date.UTC(2026, 11, 21, 0, 0, 0);
  try {
    return fn(
      createLicenseManager({
        stateDir: dir,
        fingerprint: 'ar-0123456789abcdef',
        trustedPublicKeyPem: BUILTIN_PUBLIC_KEY_PEM,
        clock: () => now,
      }),
      dir,
      now,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

test('a handshake probe sees the trial without writing anything', () => withManager((manager, dir) => {
  const s = manager.peekStatus();
  assert.equal(s.active, true);
  assert.equal(s.daysRemaining, TRIAL_DAYS);
  assert.equal(s.code, 'TRIAL_NOT_STARTED');
  assert.deepEqual(fs.readdirSync(dir), [], 'peeking must not create state');
}));

test('the initializer does start the clock, so a handshake must not call it', () => withManager((manager, dir) => {
  const started = manager.getStatus();
  assert.equal(started.code, 'TRIAL_ACTIVE');
  assert.ok(fs.readdirSync(dir).includes('license.json'), 'the initializer writes state');
  assert.equal(manager.peekStatus().code, 'TRIAL_ACTIVE', 'same clock: the trial is now running');
}));

test('MCP tools/list is admitted through the probe, not the initializer', () => {
  // A subprocess test cannot isolate the state directory: productionManager()
  // resolves it from os.userInfo().homedir, which no env var overrides on macOS.
  // Guard the wiring in source, and prove the semantics above.
  const src = fs.readFileSync(new URL('../src/mcp/server.mjs', import.meta.url), 'utf8');
  // Exactly one expression decides entry, and it must send `tools/list` to the
  // probe. Matching on the whole branch is too loose: the branch legitimately
  // mentions the initializer for `tools/call`, which *is* real use.
  const gate = src.match(/const admitted = ([^;]+);/);
  assert.ok(gate, 'the door must decide admission in one named expression');
  assert.match(gate[1], /peekLicenseState\(\)/, 'admission must be able to use the probe');
  assert.match(gate[1], /method === 'tools\/list' \? peekLicenseState\(\)\.active :/,
    'tools/list specifically must take the probe branch');
  assert.match(gate[1], /: loadOrInitLicenseState\(\)\.active/,
    'only a real tool call may start the trial');

  const imports = src.match(/import\s*\{([^}]+)\}\s*from\s*'\.\.\/license\/trial-and-buyout\.mjs'/);
  assert.ok(imports, 'the door must import from the licence module');
  assert.match(imports[1], /peekLicenseState/, 'peekLicenseState must be imported');
});

test('the MCP server advertises the published version, not a stale one', () => {
  // A client shows serverInfo.version in its own UI. Leaving it at an old value
  // makes a current install look out of date, which is the one question a
  // trial user is asking before deciding to pay.
  const src = fs.readFileSync(new URL('../src/mcp/server.mjs', import.meta.url), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const declared = src.match(/version:\s*'([^']+)'/);
  assert.ok(declared, 'serverInfo must declare a version');
  assert.equal(declared[1], pkg.version,
    `serverInfo.version (${declared[1]}) must equal package.json (${pkg.version})`);
});
