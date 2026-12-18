import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cli = fs.readFileSync(path.join(__dirname, '..', 'bin', 'agent-radar.mjs'), 'utf8');
const closing = fs.readFileSync(
  path.join(__dirname, '..', 'src', 'license', 'trial-and-buyout.mjs'),
  'utf8'
);

// A first run on a machine with no agent logs used to print two identical dashed
// rules and an empty "TOP VENDORS" heading, which reads as a broken tool. These
// assertions pin the shape of the empty state, not its wording.
test('an empty scan explains itself instead of printing empty tables', () => {
  assert.match(cli, /No agent usage found in the default locations/, 'must name the empty result');
  assert.match(cli, /empty result means empty local logs/, 'must say it is not an error');
});

test('the empty state does not advertise a flag that does not exist', () => {
  // `scan --help` is not a supported command; pointing users at it dead-ends them.
  assert.doesNotMatch(cli, /scan --help/, 'must not suggest an unsupported flag');
  // The real pointer lives in the closing note, which the CLI always prints last.
  assert.match(closing, /agent-usage-radar help/, 'must point at the real help command');
});

test('the empty state omits the vendor table but the populated path keeps it', () => {
  // Both branches must exist and be mutually exclusive around report.tools.length.
  const guarded = /if \(noToolsFound\)[\s\S]*?\}\s*else\s*\{[\s\S]*?TOP VENDORS/;
  assert.match(cli, guarded, 'TOP VENDORS must only print when tools were found');
  assert.match(cli, /const noToolsFound = report\.tools\.length === 0;/, 'guard on the tool count');
});
