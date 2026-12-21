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

test('MCP admission sends the listing and the free tool past the licence', () => {
  // A subprocess test cannot isolate the state directory: productionManager()
  // resolves it from os.userInfo().homedir, which no env var overrides on macOS.
  // Guard the wiring in source, and prove the semantics above.
  const src = fs.readFileSync(new URL('../src/mcp/server.mjs', import.meta.url), 'utf8');

  // The listing is answered unconditionally: a client whose tool list is empty
  // looks broken, and the free budget check must be visible before anyone pays.
  const list = src.match(/if \(method === 'tools\/list'\) \{\s*send\(\{ id, result: \{ tools: ([^}]+)\} \}\)/);
  assert.ok(list, 'tools/list must answer without a licence check');
  assert.match(list[1], /advertisedTools/, 'the listing must carry the tier annotations');

  // The gate keys on whether the requested tool is Pro, and nothing else. A
  // gate that keys on the licence state at all reintroduces the bug where an
  // expired trial also lost the free tool.
  const gate = src.match(/const proTool = ([^;]+);/);
  assert.ok(gate, 'the door must decide the tier in one named expression');
  assert.equal(gate[1].trim(), '!isFreeMcpTool(name)');

  // Every refusal is guarded by `proTool`: a free tool must reach the scan.
  const refusals = src.match(/if \(proTool && !loadOrInitLicenseState\(\)\.active\)/g) ?? [];
  assert.equal(refusals.length, 2, 'both the pre-scan and post-scan gate must exempt free tools');

  const imports = src.match(/import\s*\{([^}]+)\}\s*from\s*'\.\.\/license\/trial-and-buyout\.mjs'/);
  assert.ok(imports, 'the door must import from the licence module');
  assert.match(imports[1], /isFreeMcpTool/, 'the free tool set must be the single source of truth');
});

test('the free tier is a real set of tools, not a slogan', async () => {
  const { FREE_MCP_TOOLS, isFreeMcpTool } = await import('../src/license/trial-and-buyout.mjs');
  // Exactly one free tool, and it is the habit-forming one. If this ever grows
  // to include the cost breakdown there is nothing left to buy.
  assert.deepEqual(FREE_MCP_TOOLS, ['check_daily_token_budget']);
  assert.equal(isFreeMcpTool('check_daily_token_budget'), true);
  assert.equal(isFreeMcpTool('get_ai_usage_summary'), false);
  assert.equal(isFreeMcpTool('get_model_cost_breakdown'), false);
  assert.equal(isFreeMcpTool('forecast_monthly_budget'), false);

  // A free tool that is not in the server would advertise nothing.
  const src = fs.readFileSync(new URL('../src/mcp/server.mjs', import.meta.url), 'utf8');
  for (const name of FREE_MCP_TOOLS) assert.ok(src.includes(`name: '${name}'`), `${name} must exist in the server`);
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
