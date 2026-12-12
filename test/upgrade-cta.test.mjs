import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { PRO_UPGRADE_NOTICE, BUYOUT_CHECKOUT_GLOBAL } from '../src/license/trial-and-buyout.mjs';

test('Pro upgrade notice includes checkout URL, price, payment methods, and activate command, and CLI wires it with exit code 2', () => {
  assert.ok(PRO_UPGRADE_NOTICE.includes(BUYOUT_CHECKOUT_GLOBAL));
  assert.match(PRO_UPGRADE_NOTICE, /\$14\.90/);
  assert.match(PRO_UPGRADE_NOTICE, /Alipay/);
  assert.match(PRO_UPGRADE_NOTICE, /agent-usage-radar activate/);

  const cliSrc = fs.readFileSync(path.resolve('bin/agent-radar.mjs'), 'utf8');
  assert.match(cliSrc, /function requirePro\(\)[\s\S]*?console\.error\(PRO_UPGRADE_NOTICE\);[\s\S]*?process\.exitCode = 2;/);
});
