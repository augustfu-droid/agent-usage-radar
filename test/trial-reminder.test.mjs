import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  TRIAL_REMINDER_DAYS,
  trialReminder,
  BUYOUT_CHECKOUT_GLOBAL,
} from '../src/license/trial-and-buyout.mjs';

// A trial status as createLicenseManager returns it on an active trial.
const activeTrial = (daysRemaining) => ({
  tier: 'pro_trial',
  active: true,
  daysRemaining,
  code: 'TRIAL_ACTIVE',
  checkoutUrl: BUYOUT_CHECKOUT_GLOBAL,
});

test('reminder fires exactly on the reminder days and nowhere else', () => {
  for (let days = 14; days >= 0; days -= 1) {
    const notice = trialReminder(activeTrial(days));
    if (TRIAL_REMINDER_DAYS.includes(days)) {
      assert.ok(notice, `expected a reminder with ${days} days left`);
      assert.match(notice, new RegExp(String(days)));
    } else {
      assert.equal(notice, null, `expected no reminder with ${days} days left`);
    }
  }
});

test('reminder never fires without an active trial', () => {
  // The four shapes the manager can return that must stay silent, so the
  // notice can never appear on a licensed or ended install.
  const silent = [
    { tier: 'community_free', active: false, daysRemaining: 0, code: 'TRIAL_ENDED' },
    { tier: 'community_free', active: false, daysRemaining: 0, code: 'LICENSE_STATE_INVALID' },
    { tier: 'pro_licensed', active: true, daysRemaining: null, code: 'LICENSE_ACTIVE' },
    { tier: 'pro_licensed', active: true, daysRemaining: 7, code: 'LICENSE_ACTIVE' },
  ];
  for (const status of silent) {
    assert.equal(trialReminder(status), null, `${status.tier}/${status.code} must stay silent`);
  }
  assert.equal(trialReminder(null), null);
  assert.equal(trialReminder(undefined), null);
});

test('reminder rejects a non-integer or negative remaining count', () => {
  for (const days of [7.5, -1, Number.NaN, Number.POSITIVE_INFINITY, '7']) {
    assert.equal(trialReminder(activeTrial(days)), null, `${days} must not remind`);
  }
});

test('reminder carries the checkout URL, price and activate command', () => {
  const notice = trialReminder(activeTrial(3));
  assert.ok(notice.includes(BUYOUT_CHECKOUT_GLOBAL));
  assert.match(notice, /\$14\.90/);
  assert.match(notice, /agent-usage-radar activate/);
  // The free commands must stay advertised so the notice is not read as a bait.
  assert.match(notice, /scan/);
});

test('the last day is worded distinctly from the countdown days', () => {
  assert.match(trialReminder(activeTrial(1)), /last day/);
  assert.match(trialReminder(activeTrial(3)), /3 days left/);
});

test('CLI prints the reminder to stderr and never on status', () => {
  const cliSrc = fs.readFileSync(path.resolve('bin/agent-radar.mjs'), 'utf8');
  // The reminder must go to stderr so a JSON/HTML report on stdout stays parseable.
  assert.match(cliSrc, /console\.error\(notice\)/);
  assert.match(cliSrc, /function maybeRemindTrial\(command\)[\s\S]*?command === 'status'[\s\S]*?return;/);
  // And it must not fire after a failed command.
  assert.match(cliSrc, /if \(!process\.exitCode\) maybeRemindTrial\(command\);/);
});
