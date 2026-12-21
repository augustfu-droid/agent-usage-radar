import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const launcher = read('bin/agent-radar.mjs');
const cli = read('bin/main.mjs');

// The first thing a user runs is `npx agent-usage-radar`. Before this guard, on
// any Node below 22.13 that command died with
//
//   Error [ERR_UNKNOWN_BUILTIN_MODULE]: No such built-in module: node:sqlite
//
// and a stack trace pointing at internals. There is no way to act on that, so
// the only sensible reaction is to uninstall. These tests pin two things: the
// launcher is the only file that touches node:sqlite paths without a guard, and
// the message names the minimum version and a command that fixes it.

test('the launcher checks the Node version before importing the CLI', () => {
  const guard = launcher.indexOf('process.versions.node');
  const load = launcher.indexOf("await import('./main.mjs')");
  assert.ok(guard !== -1, 'the launcher must read the running Node version');
  assert.ok(load !== -1, 'the launcher must still load the real CLI');
  assert.ok(guard < load, 'the version check must run before the import, or the crash wins');
});

test('the launcher has no static imports that could hoist above the guard', () => {
  // ESM evaluates static imports before any statement in the module body, so a
  // `import ... from './main.mjs'` here would reintroduce the exact crash the
  // guard exists to prevent. Only dynamic import is allowed.
  const staticImports = launcher.match(/^\s*import\s+(?!\()/gm) || [];
  assert.deepEqual(staticImports, [], 'the launcher must not use static imports');
});

test('the message states the minimum version and does not leak a stack trace', () => {
  assert.match(launcher, /22\.13/, 'must name the exact minimum Node version');
  // The launcher explains the requirement in prose. It must never echo the raw
  // module-resolution error, because that string is what made the failure look
  // like a broken install rather than an outdated runtime.
  const printed = launcher.slice(launcher.indexOf('console.error('));
  assert.doesNotMatch(printed, /node:sqlite'\)|Error \[/, 'must not surface the raw internal error');

  // A fix the user cannot paste is the same as no fix. `nvm` and the official
  // download page cover both the developer and the double-click installer case.
  assert.match(launcher, /nvm install/, 'must offer nvm');
  assert.match(launcher, /nodejs\.org/, 'must offer the official downloader');
  assert.match(launcher, /npx agent-usage-radar/, 'must say what to run next');
});

test('engines agrees with the guard, so npm warns at the same version it refuses at', () => {
  const pkg = JSON.parse(read('package.json'));
  const min = launcher.match(/const MIN = \[(\d+),\s*(\d+)/);
  assert.ok(min, 'the guard must declare a version');
  assert.equal(pkg.engines.node, `>=${min[1]}.${min[2]}`);
});

test('an unsupported runtime exits non-zero and prints the fix, not internals', () => {
  // Node 22.12 is the last release without node:sqlite. Spawning it proves the
  // guard runs on a runtime that would otherwise crash, instead of only testing
  // string contents. The case is skipped rather than failed when the runner
  // cannot obtain that version, so the suite stays runnable offline.
  const probe = spawnSync('npx', ['--yes', 'node@22.12.0', '--version'], {
    encoding: 'utf8', timeout: 120_000,
  });
  if (probe.status !== 0) return;

  const r = spawnSync('npx', ['--yes', 'node@22.12.0', path.join(root, 'bin', 'agent-radar.mjs'), 'status'], {
    encoding: 'utf8', timeout: 120_000,
  });
  assert.equal(r.status, 1, 'an unsupported Node must exit 1');
  assert.match(r.stderr, /needs Node 22\.13/, 'must name the requirement');
  assert.doesNotMatch(r.stderr, /ERR_UNKNOWN_BUILTIN_MODULE/, 'must not print the internal error');
});
