import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createLicenseManager, issueOfflineSignedToken, verifyOfflineSignedToken,
  BUILTIN_PUBLIC_KEY_PEM, LICENSE_PRODUCT, LICENSE_ISSUER, DEFAULT_LICENSE_API } from '../src/license/trial-and-buyout.mjs';
import { projectPublicReport, assertZeroPii, sanitizeText } from '../src/utils/sanitize.mjs';
import { renderHtmlDashboard, dashboardCsp } from '../src/report/html-dashboard.mjs';
import { startUiServer } from '../src/ui/server.mjs';

const NOW = Date.UTC(2026, 10, 30), DAY = 86400_000, FP = 'ar-0000000000000001';
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-safety-'));
  return { root, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}
function issuer() {
  const pair = crypto.generateKeyPairSync('ed25519');
  return { publicKey: pair.publicKey.export({ type: 'spki', format: 'pem' }),
    sign: (claims = {}) => issueOfflineSignedToken({ id: 'synthetic-grant', product: LICENSE_PRODUCT, iss: LICENSE_ISSUER,
      tier: 'pro_buyout', iat: new Date(NOW).toISOString(), exp: null, ...claims }, pair.privateKey) };
}

test('trial persists a single deadline, expires and rejects clock rollback', () => {
  const f = fixture();
  try {
    const m = createLicenseManager({ stateDir: f.root, fingerprint: FP, clock: () => NOW });
    const first = m.getStatus();
    assert.equal(first.active, true); assert.equal(first.daysRemaining, 14);
    assert.equal(m.getStatus(NOW + DAY).trialExpiresAt, first.trialExpiresAt);
    assert.equal(m.getStatus(NOW).code, 'LICENSE_CLOCK_INVALID');
    assert.equal(m.getStatus(NOW + 14 * DAY).code, 'TRIAL_ENDED');
  } finally { f.cleanup(); }
});

test('damaged state and interrupted initialization do not create a fresh trial', () => {
  for (const type of ['damaged-json', 'interrupted-init', 'unreadable-state']) {
    const f = fixture();
    try {
      if (type === 'damaged-json') fs.writeFileSync(path.join(f.root, 'license.json'), '{');
      if (type === 'interrupted-init') fs.writeFileSync(path.join(f.root, '.trial-salt'), 'a'.repeat(64));
      if (type === 'unreadable-state') fs.mkdirSync(path.join(f.root, 'license.json'));
      const m = createLicenseManager({ stateDir: f.root, fingerprint: FP, clock: () => NOW });
      assert.equal(m.getStatus().active, false);
      assert.equal(m.getStatus().active, false);
      if (type === 'damaged-json') assert.equal(fs.readFileSync(path.join(f.root, 'license.json'), 'utf8'), '{');
    } finally { f.cleanup(); }
  }
});

test('a failed atomic write never grants the initial trial', (t) => {
  const f = fixture();
  try {
    const manager=createLicenseManager({stateDir:f.root,fingerprint:FP,clock:()=>NOW});
    const rename=t.mock.method(fs,'renameSync',()=>{throw Object.assign(new Error('SYNTHETIC_WRITE_FAILURE'),{code:'EACCES'});});
    assert.equal(manager.getStatus().active,false); rename.mock.restore();
    assert.equal(manager.getStatus().active,false);
  } finally { f.cleanup(); }
});

test('valid legacy trial migration preserves its original deadline', () => {
  const f=fixture();
  try {
    const salt='b'.repeat(64), trialStartedAt=new Date(NOW-DAY).toISOString(), trialExpiresAt=new Date(NOW+13*DAY).toISOString();
    const seal=crypto.createHmac('sha256',salt).update(`${FP}|${trialStartedAt}|${trialExpiresAt}`).digest('hex').slice(0,24);
    fs.writeFileSync(path.join(f.root,'.trial-salt'),salt);
    fs.writeFileSync(path.join(f.root,'license.json'),JSON.stringify({schemaVersion:1,fingerprint:FP,trialStartedAt,trialExpiresAt,seal}));
    const status=createLicenseManager({stateDir:f.root,fingerprint:FP,clock:()=>NOW}).getStatus();
    assert.equal(status.active,true); assert.equal(status.daysRemaining,13); assert.equal(status.trialExpiresAt,trialExpiresAt);
    assert.equal(JSON.parse(fs.readFileSync(path.join(f.root,'license.json'),'utf8')).schemaVersion,2);
  } finally { f.cleanup(); }
});

test('ordinary concurrent first-run processes share one trial and salt', async () => {
  const f = fixture();
  try {
    const moduleUrl = new URL('../src/license/trial-and-buyout.mjs', import.meta.url).href;
    const code = `import {createLicenseManager} from ${JSON.stringify(moduleUrl)};
      const status=createLicenseManager({stateDir:process.argv[1],fingerprint:'${FP}',clock:()=>${NOW}}).getStatus();
      process.stdout.write(JSON.stringify({active:status.active,expires:status.trialExpiresAt}));`;
    const results = await Promise.all(Array.from({ length: 4 }, () => new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', code, f.root], { stdio: ['ignore','pipe','pipe'], windowsHide: true });
      let output = ''; child.stdout.on('data', (d) => { output += d; });
      child.once('error', () => reject(new Error('SYNTHETIC_CHILD_FAILED')));
      child.once('close', (code) => { if (code) reject(new Error('SYNTHETIC_CHILD_FAILED')); else resolve(JSON.parse(output)); });
    })));
    assert.ok(results.every((r) => r.active)); assert.equal(new Set(results.map((r) => r.expires)).size, 1);
  } finally { f.cleanup(); }
});

test('isolated signed grant activates and reloads; release public key rejects unrelated issuer keys', async () => {
  const f = fixture(), keys = issuer();
  try {
    const token = keys.sign();
    const m = createLicenseManager({ stateDir: f.root, fingerprint: FP, trustedPublicKeyPem: keys.publicKey, clock: () => NOW });
    assert.equal(verifyOfflineSignedToken(token, keys.publicKey, { nowMs: NOW }).valid, true);
    assert.equal((await m.activate(token)).tier, 'pro_licensed');
    assert.equal(m.getStatus(NOW + DAY).active, true);
    assert.equal(crypto.createPublicKey(BUILTIN_PUBLIC_KEY_PEM).asymmetricKeyType, 'ed25519');
    assert.equal(verifyOfflineSignedToken(token).code, 'LICENSE_INVALID');
    assert.equal(verifyOfflineSignedToken(token, '').code, 'LICENSE_TRUST_UNAVAILABLE');
    const dated = keys.sign({ tier: 'pro', exp: new Date(NOW + DAY).toISOString() });
    assert.equal(verifyOfflineSignedToken(dated, keys.publicKey, { nowMs: NOW + DAY }).code, 'LICENSE_EXPIRED');
  } finally { f.cleanup(); }
});

test('a process exiting during a license lock releases it without resetting the trial', async () => {
  const f = fixture();
  try {
    const manager = createLicenseManager({ stateDir:f.root, fingerprint:FP, clock:()=>NOW });
    const expires = manager.getStatus().trialExpiresAt;
    const code = `import {DatabaseSync} from 'node:sqlite'; import path from 'node:path';
      const db=new DatabaseSync(path.join(process.argv[1],'license-state-lock.sqlite'));
      db.exec('BEGIN IMMEDIATE'); process.exit(0);`;
    await new Promise((resolve,reject) => {
      const child=spawn(process.execPath,['--input-type=module','-e',code,f.root],{stdio:'ignore',windowsHide:true});
      child.once('error',()=>reject(new Error('SYNTHETIC_CHILD_FAILED')));
      child.once('close',code=>code ? reject(new Error('SYNTHETIC_CHILD_FAILED')) : resolve());
    });
    assert.equal(manager.getStatus().trialExpiresAt, expires);
    assert.equal(manager.getStatus().activationAvailable, false);
  } finally { f.cleanup(); }
});

test('synthetic online response is a signed expiring machine receipt and raw key is not cached', async () => {
  const f = fixture(), keys = issuer(); let calls = 0;
  try {
    const signedToken = keys.sign({ fingerprint: FP, exp: new Date(NOW + DAY).toISOString() });
    const m = createLicenseManager({ stateDir: f.root, fingerprint: FP, trustedPublicKeyPem: keys.publicKey, clock: () => NOW,
      fetchImpl: async (url, options) => {
        calls++; assert.equal(url.href, DEFAULT_LICENSE_API + '/verify'); assert.equal(options.redirect, 'error');
        return new Response(JSON.stringify({ signedToken }), { status: 200 });
      } });
    await m.activate('synthetic-activation-code');
    assert.equal(calls, 1); assert.equal(m.getStatus().active, true);
    assert.equal(m.getStatus(NOW + DAY).code, 'LICENSE_EXPIRED');
    assert.equal(fs.readFileSync(path.join(f.root, 'license.json'), 'utf8').includes('synthetic-activation-code'), false);
  } finally { f.cleanup(); }
});

test('online activation persists instanceId across getStatus() rewrites and sends it on renewal', async () => {
  const f = fixture(), keys = issuer();
  const seenPayloads = [];
  let now = NOW;
  try {
    const m = createLicenseManager({
      stateDir: f.root,
      fingerprint: FP,
      trustedPublicKeyPem: keys.publicKey,
      clock: () => now,
      fetchImpl: async (_url, options) => {
        const body = JSON.parse(options.body);
        seenPayloads.push(body);
        const signedToken = keys.sign({
          id: 'inst_persisted_01',
          fingerprint: FP,
          iat: new Date(now).toISOString(),
          exp: new Date(now + 7 * DAY).toISOString(),
        });
        return new Response(JSON.stringify({ valid: true, signedToken, instanceId: 'inst_persisted_01' }), { status: 200 });
      },
    });

    await m.activate('synthetic-renewal-key');
    assert.equal(seenPayloads.length, 1);
    assert.equal(seenPayloads[0].instanceId, undefined);
    const savedAfterActivate = JSON.parse(fs.readFileSync(path.join(f.root, 'license.json'), 'utf8'));
    assert.equal(savedAfterActivate.instanceId, 'inst_persisted_01');

    // Multiple getStatus() calls rewrite license.json with updated lastSeenAt and MUST preserve instanceId
    now += 2 * DAY;
    assert.equal(m.getStatus().active, true);
    const savedAfterStatus = JSON.parse(fs.readFileSync(path.join(f.root, 'license.json'), 'utf8'));
    assert.equal(savedAfterStatus.instanceId, 'inst_persisted_01');

    // Renewal after 7 days sends persisted instanceId back to /verify and never writes raw key to disk
    now += 6 * DAY;
    assert.equal(m.getStatus().code, 'LICENSE_EXPIRED');
    await m.activate('synthetic-renewal-key');
    assert.equal(seenPayloads.length, 2);
    assert.equal(seenPayloads[1].instanceId, 'inst_persisted_01');
    const rawDisk = fs.readFileSync(path.join(f.root, 'license.json'), 'utf8');
    assert.equal(rawDisk.includes('synthetic-renewal-key'), false);
    assert.equal(JSON.parse(rawDisk).instanceId, 'inst_persisted_01');
  } finally { f.cleanup(); }
});

test('legacy v1.2.0 expired online receipt without top-level instanceId recovers claims.id for renewal', async () => {
  const f = fixture(), keys = issuer();
  const seenPayloads = [];
  const renewalNow = NOW + 10 * DAY;
  try {
    // Write a legacy v1.2.0 license.json: mode === 'online', expired signedToken, NO top-level instanceId
    const expiredLegacyToken = keys.sign({
      id: 'inst_legacy_v120',
      fingerprint: FP,
      iat: new Date(NOW).toISOString(),
      exp: new Date(NOW + 7 * DAY).toISOString(),
    });
    fs.writeFileSync(path.join(f.root, 'license.json'), JSON.stringify({
      schemaVersion: 2,
      signedToken: expiredLegacyToken,
      mode: 'online',
      lastSeenAt: new Date(NOW + 6 * DAY).toISOString(),
    }));

    const m = createLicenseManager({
      stateDir: f.root,
      fingerprint: FP,
      trustedPublicKeyPem: keys.publicKey,
      clock: () => renewalNow,
      fetchImpl: async (_url, options) => {
        const body = JSON.parse(options.body);
        seenPayloads.push(body);
        const refreshedToken = keys.sign({
          id: 'inst_legacy_v120',
          fingerprint: FP,
          iat: new Date(renewalNow).toISOString(),
          exp: new Date(renewalNow + 7 * DAY).toISOString(),
        });
        return new Response(JSON.stringify({ valid: true, signedToken: refreshedToken, instanceId: 'inst_legacy_v120' }), { status: 200 });
      },
    });

    assert.equal(m.getStatus().code, 'LICENSE_EXPIRED');
    await m.activate('synthetic-legacy-renewal-key');
    assert.equal(seenPayloads.length, 1);
    assert.equal(seenPayloads[0].instanceId, 'inst_legacy_v120');
    assert.equal(JSON.parse(fs.readFileSync(path.join(f.root, 'license.json'), 'utf8')).instanceId, 'inst_legacy_v120');
    assert.equal(m.getStatus().active, true);
  } finally { f.cleanup(); }
});

test('public projection preserves costs, nullable amounts, coverage and idempotence', () => {
  const source = { generatedAt: new Date(NOW).toISOString(), pricingCatalog: { revision: 2, sourceType: 'embedded', sourceUrl: 'unused' },
    summary: { totalCreditsUsed: null, totalCacheSavedUsd: -3, costCoverage: 'partial', hasUndatedUsage: true,
      creditsByTool: [{ toolId:'tool-a', creditsUsed:4 }, { toolId:'tool-b', creditsUsed:9 }] },
    models: [{ rawModel:'gpt-6.2-sol', cacheSavedUsd:-2, matchKinds:['exact'], unpricedTokens:4 }],
    dailySeries:[{ day:'2026-11-30', approxUsd:null, knownUsd:1, hasUnpricedActivity:true }],
    ledgerStatus: { coverage: { status:'partial', legacyUnverifiedRows:2, legacyBalancesIncluded:false } },
    privateData:'not public', license: { fingerprint:FP, signedToken:'not public' } };
  const result = projectPublicReport(source);
  assert.deepEqual(projectPublicReport(result), result);
  assert.equal(result.schemaVersion, 2); assert.equal(result.summary.totalCreditsUsed, null);
  assert.equal(result.summary.totalCacheSavedUsd, -3); assert.equal(result.models[0].cacheSavedUsd, -2);
  assert.equal(result.dailySeries[0].approxUsd, null); assert.equal(result.privateData, undefined);
  assert.equal(result.license.fingerprint, undefined); assert.equal(result.pricingCatalog.sourceUrl, undefined);
});

test('synthetic personal strings are removed without matching ordinary username substrings', () => {
  const syntheticSecret = ['sk', 'test', '0'.repeat(16)].join('-');
  const cleaned = sanitizeText(`C:\\Users\\SyntheticPerson\\notes.txt sample@example.invalid ${syntheticSecret}`);
  assert.equal(cleaned.includes('SyntheticPerson'), false); assert.ok(assertZeroPii(cleaned));
  assert.ok(assertZeroPii({ outputTokens:4, description:'professional tools' }, ['pro','output']));
});

test('dashboard projects data and grants only exact inline script hashes', () => {
  const html = renderHtmlDashboard({ generatedAt:new Date(NOW).toISOString(), models:[{ rawModel:'model < display > & value' }], unknown:'PRIVATE_FIELD' });
  const policy = dashboardCsp(html);
  assert.equal(/script-src 'unsafe-inline'/.test(policy), false);
  for (const match of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) {
    const hash = crypto.createHash('sha256').update(match[1]).digest('base64'); assert.ok(policy.includes(hash));
  }
  assert.equal(html.includes('PRIVATE_FIELD'), false);
  const data = html.match(/<script id="radar-data" type="application\/json">([\s\S]*?)<\/script>/)[1];
  assert.equal(data.includes('<'), false); assert.equal(data.includes('&'), false);
});

test('normal loopback UI reads snapshots and performs a same-origin authorized refresh', async () => {
  let now = NOW, calls = 0, active = true;
  const {server, url} = await startUiServer({ port:0, open:false, refreshIntervalMs:1000,
    clock:()=>now, getLicense:()=>({ active, tier:active?'pro_trial':'community_free' }),
    scan:async()=>{ calls++; return {generatedAt:new Date(now).toISOString(),summary:{totalTokens:calls}}; } });
  try {
    const page = await fetch(url); assert.equal(page.status,200);
    const html = await page.text(); assert.ok(page.headers.get('content-security-policy').includes('sha256-'));
    const token = html.match(/'x-radar-refresh':'([a-f0-9]{64})'/)[1];
    const snapshot = await fetch(new URL('/api/report.json',url)); assert.equal(snapshot.status,200);
    assert.equal((await snapshot.json()).summary.totalTokens,1); assert.equal(calls,1);
    now += 1000;
    const refreshed = await fetch(new URL('/api/refresh',url), {method:'POST',headers:{origin:new URL(url).origin,'x-radar-refresh':token}});
    assert.equal(refreshed.status,200); assert.equal(calls,2);
    const repeated = await fetch(new URL('/api/refresh',url), {method:'POST',headers:{origin:new URL(url).origin,'x-radar-refresh':token}});
    assert.equal(repeated.status,429); assert.equal(calls,2);
    active=false;
    const expired = await fetch(new URL('/api/report.json',url)); assert.equal(expired.status,403);
    assert.equal(await expired.text(),'LICENSE_REQUIRED'); assert.equal(calls,2);
  } finally { await new Promise((resolve)=>server.close(resolve)); }
});
