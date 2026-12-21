/** Local trial and verified signed grants. No private keys belong in this module.
 * Release dependency: obtain the issuer's public key and confirm the AR1 claims and
 * signed /verify receipt contract before enabling commercial activation. Offline
 * perpetual grants cannot be remotely revoked; online grants expire within 7 days.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const TRIAL_DAYS = 14;
export const BUYOUT_CHECKOUT_GLOBAL = 'https://kestreldevtools.site/radar.html#buy';

/** The free tier is a product, not a refusal.
 *
 * The whole product used to sit behind one price: `scan` printed a terminal
 * summary and every other surface — the dashboard, the export, the whole MCP
 * server — returned an upgrade notice. A user therefore had to pay $14.90 to
 * find out whether the tool knew anything they did not already know, which is
 * the wrong order. Everything below `FREE_EXPORT_DAYS` and `FREE_MCP_TOOLS`
 * is decided here so the CLI, the MCP door and the marketing copy cannot drift
 * apart: one constant changes every surface that names a limit.
 */
export const FREE_EXPORT_DAYS = 7;

/** MCP tools an unlicensed install may call, forever, without starting the
 * trial. Exactly one is free on purpose: a budget check is the thing an agent
 * can run on every session, so it becomes a habit. The two that answer "where
 * did the money actually go" stay Pro — that is the question worth paying for.
 */
export const FREE_MCP_TOOLS = ['check_daily_token_budget'];

export const isFreeMcpTool = (name) => FREE_MCP_TOOLS.includes(name);

/** The free export window, expressed as a date range.
 *
 * `json` used to be a hard Pro gate, so a user who had not paid could not take
 * their own numbers anywhere — not into a spreadsheet, not into a ticket. That
 * made the free tier mute. Seven days is enough to prove the numbers are real
 * and to answer "what did this week cost", while lifetime history and the
 * dashboard stay the reason to buy.
 *
 * Only ever narrows: a Pro range passes through untouched, and a range the user
 * typed is honoured when it already fits inside the window.
 */
export function clampFreeExportRange(range, nowMs = Date.now()) {
  const day = (ms) => new Date(ms).toISOString().slice(0, 10);
  const toDay = day(nowMs);
  const fromDay = day(nowMs - (FREE_EXPORT_DAYS - 1) * 86400_000);
  const from = range?.from && range.from > fromDay ? range.from : fromDay;
  const to = range?.to && range.to < toDay ? range.to : toDay;
  if (from > to) return { range: { from: toDay, to: toDay }, clamped: true };
  const clamped = !range || range.from !== from || range.to !== to;
  return { range: { from, to }, clamped };
}

/** Said after a clamped export. Names what was cut and what was kept, because
 * an export that silently returns fewer days than asked for is a data bug from
 * the user's side of the screen. */
export function freeExportNote(range) {
  return [
    `Community export covers the last ${FREE_EXPORT_DAYS} days (${range.from} to ${range.to}).`,
    '  • Full history, the dashboard and the "$ where did it go" MCP tools are Pro:',
    `  • Early-Bird Pro ($14.90 one-time · 3 devices): ${BUYOUT_CHECKOUT_GLOBAL}`,
  ].join('\n');
}

export const PRO_UPGRADE_NOTICE = [
  'Pro feature. Community stays free forever: `scan`, `sync-prices`, a 7-day `json` export, and the MCP budget check.',
  '  • Check status : npx agent-usage-radar status',
  `  • Early-Bird Pro ($14.90 one-time · 3 devices · Card / Apple Pay / Alipay): ${BUYOUT_CHECKOUT_GLOBAL}`,
  '  • Activate key : npx agent-usage-radar activate <your-license-key>',
].join('\n');
export const DEFAULT_LICENSE_API = 'https://creem-license-proxy.kestrel-devtools.workers.dev';

/** Days before the trial ends at which a reminder is worth showing.
 * A trial converts on the run where the user still uses the tool, so the
 * notice has to appear while Pro features still work. Waiting for the first
 * rejected command means the deadline has already passed and the user has
 * usually stopped running the tool. */
export const TRIAL_REMINDER_DAYS = [7, 3, 1];

/** Trial reminder shown while the trial is still active.
 * Returns null for licensed installs, ended trials, and days that are not a
 * reminder day, so the caller can gate on a single value.
 */
export function trialReminder(status) {
  if (!status || status.tier !== 'pro_trial' || status.active !== true) return null;
  // A trial that has not begun has no deadline to remind anyone about.
  if (status.code === 'TRIAL_NOT_STARTED') return null;
  const days = status.daysRemaining;
  if (!Number.isSafeInteger(days) || !TRIAL_REMINDER_DAYS.includes(days)) return null;
  const tail = days === 1 ? 'last day of the Pro trial' : `${days} days left in the Pro trial`;
  return [
    `Heads up: ${tail}.`,
    '  • Keep budget overrun forecasts, full history, the dashboard and the cost-breakdown MCP tools:',
    `  • Early-Bird Pro ($14.90 one-time · 3 devices · Card / Apple Pay / Alipay): ${BUYOUT_CHECKOUT_GLOBAL}`,
    '  • Already have a key? npx agent-usage-radar activate <your-license-key>',
    `  • Community stays free: scan, sync-prices, last-${FREE_EXPORT_DAYS}-days json, MCP budget check.`,
  ].join('\n');
}

/** Closing note printed after a scan, when the user has just been shown the
 * money. `scan` is free forever, which is right — but it used to end on a row
 * of `=` with no way forward, so the moment the user actually feels the cost
 * (and therefore wants the dashboard and the export) was wasted.
 *
 * Returns null for a paid license: someone who already bought does not need to
 * be sold to again on every run.
 */
export function scanClosingNote(status, knownUsd) {
  if (!status || status.tier === 'pro_licensed') return null;
  const spent = Number(knownUsd);
  const money = Number.isFinite(spent) && spent > 0 ? `$${spent.toFixed(2)}` : null;
  const found = money ? `Found ${money} of known spend.` : 'Scan complete.';
  const lines = [];
  if (status?.tier === 'pro_trial' && status.code === 'TRIAL_NOT_STARTED') {
    // The trial is an unopened offer, not a running clock. Saying "active"
    // here would be a lie the user can check with `status`.
    lines.push(`${found} Your ${TRIAL_DAYS}-day Pro trial has not started yet.`);
    lines.push('  • Forecast when you will hit your monthly cap: npx agent-usage-radar budget --monthly 200');
    lines.push('  • Start it when you want the dashboard: npx agent-usage-radar html');
    lines.push('  • Machine-readable copy: npx agent-usage-radar json --out usage.json');
  } else if (status?.tier === 'pro_trial' && status.active === true) {
    const days = status.daysRemaining;
    const left = Number.isSafeInteger(days) ? ` — ${days} day${days === 1 ? '' : 's'} left` : '';
    lines.push(`${found} Pro trial active${left}.`);
    // A trial only converts if the user actually touches a Pro feature while it
    // is still on. Naming the exact command is the difference between "unlocked"
    // (abstract) and "run this now" (action).
    lines.push('  • Forecast monthly overrun & top burn drivers: npx agent-usage-radar budget --monthly 200');
    lines.push('  • Turn this into a dashboard you can keep: npx agent-usage-radar html');
    lines.push('  • Machine-readable copy: npx agent-usage-radar json --out usage.json');
  } else {
    // The free tier is a product. Listing only what is locked told a user the
    // tool was useless to them, which is how a free tier gets uninstalled
    // instead of upgraded. Name the two things that work right now.
    lines.push(`${found} Community scan stays free.`);
    lines.push(`  • Free now: last-${FREE_EXPORT_DAYS}-days JSON export — npx agent-usage-radar json --out usage.json`);
    lines.push('  • Free forever for agents: the MCP budget check — npx agent-usage-radar mcp');
    lines.push('  • Pro adds: monthly overrun forecasts, full history, the HTML dashboard, and the cost-breakdown MCP tools.');
  }
  lines.push(`  • Keep them for good ($14.90 one-time · 3 devices): ${BUYOUT_CHECKOUT_GLOBAL}`);
  lines.push('  • Full command reference: npx agent-usage-radar help');
  return lines.join('\n');
}

// Official Kestrel DevTools Ed25519 release public key (SPKI PEM).
// Environment variables and license.json are never trust roots.
export const BUILTIN_PUBLIC_KEY_PEM = [
  '-----BEGIN PUBLIC KEY-----',
  'MCowBQYDK2VwAyEAn9klT9YJU9PiAoBYtx4Z2dKfnkTB5qfeWvx1pGtmknw=',
  '-----END PUBLIC KEY-----',
].join('\n');
export const LICENSE_PRODUCT = 'agent-usage-radar';
export const LICENSE_ISSUER = 'kestrel-devtools';
const DAY_MS = 86400_000;
const MAX_BYTES = 32768;
const INSTANCE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const isoMs = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v)
  && Number.isFinite(Date.parse(v)) && new Date(Date.parse(v)).toISOString() === v ? Date.parse(v) : NaN;
const validNow = (n) => Number.isSafeInteger(n) && n >= 0 && n < 8640000000000000;
const fail = (code) => Object.assign(new Error(code), { code });
const invalid = (code) => ({ valid: false, error: code, code });
const sanitizeInstanceId = (raw) => {
  const value = typeof raw === 'string' ? raw.trim() : '';
  return INSTANCE_ID_RE.test(value) ? value : '';
};

function extractKnownInstanceId(state, trustedPublicKeyPem, fingerprint) {
  if (!state || typeof state !== 'object') return '';
  const direct = sanitizeInstanceId(state.instanceId);
  if (direct) return direct;
  if (state.mode !== 'online' || !trustedPublicKeyPem) return '';
  const token = state.signedToken || state.licenseKey;
  if (typeof token !== 'string' || token.length > MAX_BYTES) return '';
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'AR1' || !parts.slice(1).every((p) => /^[A-Za-z0-9_-]+$/.test(p))) return '';
  try {
    const key = crypto.createPublicKey(trustedPublicKeyPem);
    const bytes = Buffer.from(parts[1], 'base64url');
    const sig = Buffer.from(parts[2], 'base64url');
    if (key.asymmetricKeyType !== 'ed25519' || sig.length !== 64
      || bytes.toString('base64url') !== parts[1] || sig.toString('base64url') !== parts[2]
      || !crypto.verify(null, Buffer.from(parts[1]), key, sig)) return '';
    const claims = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (!claims || Array.isArray(claims)
      || claims.product !== LICENSE_PRODUCT || claims.iss !== LICENSE_ISSUER
      || claims.fingerprint !== fingerprint) return '';
    return sanitizeInstanceId(claims.id);
  } catch {
    return '';
  }
}

export function getMachineFingerprint() {
  const raw = `${os.hostname()}|${os.platform()}|${os.arch()}|${os.userInfo().username}`;
  return `ar-${crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16)}`;
}

/** Explicit-key cryptographic primitive; application entry points use only their manager's root. */
export function verifyOfflineSignedToken(token, publicKeyPem = BUILTIN_PUBLIC_KEY_PEM, { nowMs = Date.now(), fingerprint, online = false } = {}) {
  if (!publicKeyPem) return invalid('LICENSE_TRUST_UNAVAILABLE');
  if (!validNow(nowMs) || typeof token !== 'string' || token.length > MAX_BYTES) return invalid('LICENSE_INVALID');
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'AR1' || !parts.slice(1).every((p) => /^[A-Za-z0-9_-]+$/.test(p))) return invalid('LICENSE_INVALID');
  try {
    const key = crypto.createPublicKey(publicKeyPem);
    const bytes = Buffer.from(parts[1], 'base64url');
    const sig = Buffer.from(parts[2], 'base64url');
    if (key.asymmetricKeyType !== 'ed25519' || sig.length !== 64 || bytes.toString('base64url') !== parts[1]
      || sig.toString('base64url') !== parts[2] || !crypto.verify(null, Buffer.from(parts[1]), key, sig)) return invalid('LICENSE_INVALID');
    const claims = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    const allowed = new Set(['id', 'product', 'iss', 'tier', 'iat', 'nbf', 'exp', 'fingerprint']);
    if (!claims || Array.isArray(claims) || Object.keys(claims).some((k) => !allowed.has(k))
      || claims.product !== LICENSE_PRODUCT || claims.iss !== LICENSE_ISSUER
      || !['pro', 'pro_buyout'].includes(claims.tier) || typeof claims.id !== 'string'
      || !/^[A-Za-z0-9_-]{1,96}$/.test(claims.id)) return invalid('LICENSE_CLAIMS_INVALID');
    const issued = isoMs(claims.iat), exp = claims.exp === null ? null : isoMs(claims.exp);
    const nbf = claims.nbf === undefined ? issued : isoMs(claims.nbf);
    if (!Number.isFinite(issued) || !Number.isFinite(nbf) || issued > nowMs || nbf < issued || nbf > nowMs
      || (exp !== null && (!Number.isFinite(exp) || exp <= issued || exp <= nbf))
      || (claims.tier !== 'pro_buyout' && exp === null)) return invalid('LICENSE_CLAIMS_INVALID');
    if (exp !== null && nowMs >= exp) return invalid('LICENSE_EXPIRED');
    if (claims.fingerprint !== undefined && (typeof claims.fingerprint !== 'string'
      || !/^ar-[a-f0-9]{16}$/.test(claims.fingerprint) || claims.fingerprint !== fingerprint)) return invalid('LICENSE_MACHINE_MISMATCH');
    if (online && (claims.fingerprint !== fingerprint || exp === null || exp - issued > 7 * DAY_MS)) return invalid('LICENSE_RECEIPT_INVALID');
    return { valid: true, id: claims.id, tier: claims.tier, expiresAt: claims.exp, issuedAt: claims.iat };
  } catch { return invalid('LICENSE_INVALID'); }
}

// Utility for tests and publisher-side tooling. Never reads a key from disk.
export function issueOfflineSignedToken(claims, privateKeyPem, prefix = 'AR1') {
  if (prefix !== 'AR1') throw fail('LICENSE_FORMAT_UNSUPPORTED');
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `AR1.${payload}.${crypto.sign(null, Buffer.from(payload), privateKeyPem).toString('base64url')}`;
}

function atomicWriteJson(file, obj) {
  const temp = `${file}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`;
  let fd;
  try {
    fd = fs.openSync(temp, 'wx', 0o600);
    fs.writeFileSync(fd, JSON.stringify(obj) + '\n');
    fs.fsyncSync(fd);
    fs.closeSync(fd); fd = undefined;
    fs.renameSync(temp, file);
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    try { fs.unlinkSync(temp); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
}

function readText(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_BYTES) throw fail('LICENSE_STATE_INVALID');
    return fs.readFileSync(fd, 'utf8');
  } finally { fs.closeSync(fd); }
}
function maybeRead(file) {
  try { return readText(file); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}
function seal(state, salt) {
  return crypto.createHmac('sha256', salt).update(JSON.stringify([
    state.schemaVersion, state.fingerprint, state.trialStartedAt, state.trialExpiresAt, state.lastSeenAt,
  ])).digest('hex');
}
function inactive(code) {
  return { tier: 'community_free', active: false, daysRemaining: 0, code,
    modeLabel: code === 'TRIAL_ENDED' ? 'Community Free (Trial Ended)' : 'Community Free (License Unavailable)',
    checkoutUrl: BUYOUT_CHECKOUT_GLOBAL, activationAvailable: Boolean(BUILTIN_PUBLIC_KEY_PEM) };
}

/** Dependency injection is explicit and instance-local, for synthetic tests/embedded integrations.
 * The CLI/default exports never accept a caller-supplied trust root or endpoint.
 */
export function createLicenseManager({ stateDir, fingerprint, trustedPublicKeyPem = '', clock = Date.now,
  apiBase = DEFAULT_LICENSE_API, fetchImpl = globalThis.fetch } = {}) {
  if (!path.isAbsolute(stateDir || '') || !/^ar-[a-f0-9]{16}$/.test(fingerprint || '')) throw fail('LICENSE_CONFIG_INVALID');
  const file = path.join(stateDir, 'license.json'), saltFile = path.join(stateDir, '.trial-salt');
  const lock = path.join(stateDir, 'license-state-lock.sqlite');
  function locked(fn) {
    fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    // SQLite's OS locks serialize cooperating processes and are released on exit.
    // This database holds no trial, machine, key, or customer data.
    const db = new DatabaseSync(lock);
    let transaction = false;
    try {
      db.exec('PRAGMA busy_timeout = 1500; BEGIN IMMEDIATE'); transaction = true;
      const result = fn(); db.exec('COMMIT'); transaction = false; return result;
    } finally {
      try { if (transaction) db.exec('ROLLBACK'); } finally { db.close(); }
    }
  }
  function readState() {
    const raw = maybeRead(file);
    if (raw === null) return null;
    const value = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw fail('LICENSE_STATE_INVALID');
    return value;
  }
  /** Shared evaluation. `persist` is false for the read-only probe behind
   * `status`: a diagnostic command must never create, refresh or consume the
   * trial. Writes stay in this one place so the two paths cannot diverge.
   */
  function evaluate(now, persist) {
    let state = readState();
    const salt = maybeRead(saltFile);
    if (state === null) {
      // Partial initialization is recoverable only by support, never a new free trial.
      if (salt !== null) return inactive('LICENSE_STATE_INVALID');
      if (!persist) {
        // The entitlement is offered but not yet taken. Round-tripping this
        // through disk would start the 14-day clock on a user who only asked
        // whether the tool is installed correctly.
        return { tier: 'pro_trial', active: true, daysRemaining: TRIAL_DAYS, code: 'TRIAL_NOT_STARTED',
          activationAvailable: Boolean(trustedPublicKeyPem), trialStartedAt: null, trialExpiresAt: null,
          modeLabel: `Pro Trial (${TRIAL_DAYS}d available, not started)`, checkoutUrl: BUYOUT_CHECKOUT_GLOBAL };
      }
      const freshSalt = crypto.randomBytes(32).toString('hex');
      fs.writeFileSync(saltFile, freshSalt, { flag: 'wx', mode: 0o600 });
      state = { schemaVersion: 2, fingerprint, trialStartedAt: new Date(now).toISOString(),
        trialExpiresAt: new Date(now + TRIAL_DAYS * DAY_MS).toISOString(), lastSeenAt: new Date(now).toISOString() };
      state.seal = seal(state, freshSalt);
      atomicWriteJson(file, state);
      return { tier: 'pro_trial', active: true, daysRemaining: TRIAL_DAYS, code: 'TRIAL_ACTIVE', activationAvailable: Boolean(trustedPublicKeyPem),
        trialStartedAt: state.trialStartedAt, trialExpiresAt: state.trialExpiresAt,
        modeLabel: `Pro Trial (${TRIAL_DAYS}d left)`, checkoutUrl: BUYOUT_CHECKOUT_GLOBAL };
    }
    if (state.signedToken || state.licenseKey) {
      const check = verifyOfflineSignedToken(state.signedToken || state.licenseKey, trustedPublicKeyPem,
        { nowMs: now, fingerprint, online: state.mode === 'online' });
      if (!check.valid) return inactive(check.code);
      if (state.lastSeenAt !== undefined && (!Number.isFinite(isoMs(state.lastSeenAt)) || now < isoMs(state.lastSeenAt))) return inactive('LICENSE_CLOCK_INVALID');
      if (persist) {
        const preservedInstanceId = sanitizeInstanceId(state.instanceId);
        atomicWriteJson(file, { schemaVersion: 2, signedToken: state.signedToken || state.licenseKey,
          mode: state.mode === 'online' ? 'online' : 'offline',
          ...(preservedInstanceId ? { instanceId: preservedInstanceId } : {}),
          lastSeenAt: new Date(now).toISOString() });
      }
      return { tier: 'pro_licensed', active: true, daysRemaining: null, expiresAt: check.expiresAt, activationAvailable: Boolean(trustedPublicKeyPem),
        modeLabel: check.expiresAt === null ? 'Perpetual Pro (Signature Verified)' : 'Pro (Signature Verified)',
        code: 'LICENSE_ACTIVE', checkoutUrl: BUYOUT_CHECKOUT_GLOBAL };
    }
    if (!salt || !/^[a-f0-9]{64}$/.test(salt) || state.fingerprint !== fingerprint) return inactive('LICENSE_STATE_INVALID');
    const start = isoMs(state.trialStartedAt), end = isoMs(state.trialExpiresAt);
    if (!Number.isFinite(start) || end - start !== TRIAL_DAYS * DAY_MS) return inactive('LICENSE_STATE_INVALID');
    if (state.schemaVersion === 1) {
      // Preserve the original deadline of a valid old trial. No new entitlement is created.
      const legacy = crypto.createHmac('sha256', salt).update(`${fingerprint}|${state.trialStartedAt}|${state.trialExpiresAt}`).digest('hex').slice(0, 24);
      if (state.seal !== legacy) return inactive('LICENSE_STATE_INVALID');
      state = { schemaVersion: 2, fingerprint, trialStartedAt: state.trialStartedAt,
        trialExpiresAt: state.trialExpiresAt, lastSeenAt: state.trialStartedAt };
      state.seal = seal(state, salt);
    }
    if (state.schemaVersion !== 2 || state.seal !== seal(state, salt) || !Number.isFinite(isoMs(state.lastSeenAt))) return inactive('LICENSE_STATE_INVALID');
    if (now < start || now < isoMs(state.lastSeenAt)) return inactive('LICENSE_CLOCK_INVALID');
    if (persist) {
      state.lastSeenAt = new Date(now).toISOString(); state.seal = seal(state, salt);
      atomicWriteJson(file, state);
    }
    const daysRemaining = Math.ceil(Math.max(0, end - now) / DAY_MS);
    return daysRemaining ? { tier: 'pro_trial', active: true, daysRemaining, code: 'TRIAL_ACTIVE', activationAvailable: Boolean(trustedPublicKeyPem),
      trialStartedAt: state.trialStartedAt, trialExpiresAt: state.trialExpiresAt,
      modeLabel: `Pro Trial (${daysRemaining}d left)`, checkoutUrl: BUYOUT_CHECKOUT_GLOBAL } : inactive('TRIAL_ENDED');
  }
  const statusAt = (nowOverride, persist) => {
    const now = nowOverride === undefined ? clock() : nowOverride;
    if (!validNow(now)) return inactive('LICENSE_CLOCK_INVALID');
    return evaluate(now, persist);
  };
  function getStatus(nowOverride) {
    try {
      const result = locked(() => statusAt(nowOverride, true));
      return { ...result, activationAvailable: Boolean(trustedPublicKeyPem) };
    } catch { return { ...inactive('LICENSE_STATE_UNAVAILABLE'), activationAvailable: Boolean(trustedPublicKeyPem) }; }
  }
  /** Read-only: reports what the user would be entitled to, without creating
   * any state. Deliberately takes no lock, because acquiring one would create
   * the state directory and the lock database on a machine that has neither.
   * Never use this to authorize a Pro feature.
   */
  function peekStatus(nowOverride) {
    try { return { ...statusAt(nowOverride, false), activationAvailable: Boolean(trustedPublicKeyPem) }; }
    catch { return { ...inactive('LICENSE_STATE_UNAVAILABLE'), activationAvailable: Boolean(trustedPublicKeyPem) }; }
  }
  async function activate(licenseKey) {
    if (!trustedPublicKeyPem) throw fail('LICENSE_TRUST_UNAVAILABLE');
    if (typeof licenseKey !== 'string' || !licenseKey.trim() || licenseKey.length > MAX_BYTES) throw fail('LICENSE_INVALID');
    const key = licenseKey.trim();
    let existingInstanceId = '';
    try { existingInstanceId = extractKnownInstanceId(readState(), trustedPublicKeyPem, fingerprint); } catch { existingInstanceId = ''; }
    let signedToken = key, mode = 'offline', returnedInstanceId = '';
    if (!key.startsWith('AR1.')) {
      // Only the pinned HTTPS endpoint may receive commercial keys; no redirects or env override.
      let endpoint;
      try { endpoint = new URL(apiBase); } catch { throw fail('LICENSE_ENDPOINT_INVALID'); }
      if (endpoint.href !== DEFAULT_LICENSE_API + '/') throw fail('LICENSE_ENDPOINT_INVALID');
      let response;
      try { response = await fetchImpl(new URL('/verify', endpoint), { method: 'POST', redirect: 'error',
        headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(12000),
        body: JSON.stringify({
          licenseKey: key,
          instanceName: fingerprint,
          ...(existingInstanceId ? { instanceId: existingInstanceId } : {}),
          product: LICENSE_PRODUCT,
        }) });
        if (!response.ok) throw fail('LICENSE_SERVICE_UNAVAILABLE');
        const reader = response.body?.getReader();
        if (!reader) throw fail('LICENSE_RECEIPT_INVALID');
        const chunks = []; let size = 0;
        try { while (true) { const part = await reader.read(); if (part.done) break;
          size += part.value.length; if (size > MAX_BYTES) throw fail('LICENSE_RECEIPT_INVALID'); chunks.push(Buffer.from(part.value));
        } } finally { await reader.cancel().catch(() => {}); }
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        signedToken = body.signedToken; mode = 'online';
        returnedInstanceId = sanitizeInstanceId(body.instanceId);
      } catch { throw fail('LICENSE_SERVICE_UNAVAILABLE'); }
    }
    const check = verifyOfflineSignedToken(signedToken, trustedPublicKeyPem, { nowMs: clock(), fingerprint, online: mode === 'online' });
    if (!check.valid) throw fail(check.code);
    try { locked(() => { const now = clock();
      const current = verifyOfflineSignedToken(signedToken, trustedPublicKeyPem, { nowMs: now, fingerprint, online: mode === 'online' });
      if (!current.valid) throw fail(current.code);
      const persistedInstanceId = mode === 'online'
        ? (returnedInstanceId || sanitizeInstanceId(current.id) || existingInstanceId)
        : '';
      atomicWriteJson(file, {
        schemaVersion: 2,
        signedToken,
        mode,
        ...(persistedInstanceId ? { instanceId: persistedInstanceId } : {}),
        lastSeenAt: new Date(now).toISOString(),
      });
    }); } catch { throw fail('LICENSE_STATE_UNAVAILABLE'); }
    return { tier: 'pro_licensed', mode };
  }
  return Object.freeze({ getStatus, peekStatus, activate });
}
function productionManager() {
  // Preserve the original default state and schema-1 migration; report/cache
  // AGENT_RADAR_HOME does not change the installed trial. Legacy custom locations
  // need an explicit support migration, never automatic entitlement recreation.
  return createLicenseManager({ stateDir: path.join(os.userInfo().homedir, '.agent-radar'),
    fingerprint: getMachineFingerprint(), trustedPublicKeyPem: BUILTIN_PUBLIC_KEY_PEM });
}
export function loadOrInitLicenseState(nowMs) {
  try { return productionManager().getStatus(nowMs); } catch { return inactive('LICENSE_STATE_UNAVAILABLE'); }
}
/** Diagnostic view of the license. Unlike loadOrInitLicenseState it never
 * starts the trial clock, so `status` on a fresh install reports 14 days
 * available instead of silently burning day one.
 */
export function peekLicenseState(nowMs) {
  try { return productionManager().peekStatus(nowMs); } catch { return inactive('LICENSE_STATE_UNAVAILABLE'); }
}
export async function activateBuyoutLicense(key) { return productionManager().activate(key); }
