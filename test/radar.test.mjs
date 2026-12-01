import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { sanitizePath, redactSecrets, assertZeroPii } from '../src/utils/sanitize.mjs';
import { loadPricingCatalog, estimateTokenCost } from '../src/pricing/catalog.mjs';
import {
  issueOfflineSignedToken,
  verifyOfflineSignedToken,
  createLicenseManager,
} from '../src/license/trial-and-buyout.mjs';
import { scanCodex } from '../src/adapters/codex.mjs';
import { scanHermes } from '../src/adapters/hermes.mjs';
import { scanDreamina } from '../src/adapters/dreamina.mjs';

function makeTempEnv(prefix = 'ar_test_') {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  return {
    root: tmpRoot,
    env: {
      envId: 'host',
      label: 'Test',
      isWsl: false,
      homeDir: tmpRoot,
      appData: '',
      localAppData: '',
      configRoots: [],
    },
    cleanup() {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    },
  };
}

test('Zero-PII sanitizer masks Windows, POSIX, WSL UNC, URL-encoded usernames and secrets', () => {
  const sample = [
    'C:\\Users\\AliceSmith\\Downloads\\repo',
    '\\\\wsl.localhost\\Ubuntu\\home\\alicesmith\\.hermes\\state.db',
    '/home/AliceSmith/projects',
    'file:///Users/AliceSmith/Desktop',
    'token=sk-proj-1234567890abcdef123456',
    'email=dev@example.com',
  ].join('\n');

  const cleaned = redactSecrets(sanitizePath(sample, ['AliceSmith', 'alicesmith']));
  assert.doesNotMatch(cleaned, /AliceSmith/i);
  assert.doesNotMatch(cleaned, /sk-proj-/);
  assert.doesNotMatch(cleaned, /dev@example\.com/);
  assert.match(cleaned, /wsl:\/\/Ubuntu\/~/);
  assert.ok(assertZeroPii(cleaned, ['AliceSmith']));

  assert.throws(() => assertZeroPii('C:\\Users\\TestLeakUser\\secret', ['TestLeakUser']), /Zero-PII/);
});

test('Codex adapter subtracts cached_input_tokens from input_tokens and handles segment resets', async () => {
  const { root, env, cleanup } = makeTempEnv('ar_codex_');
  try {
    const codexDir = path.join(root, '.codex');
    const sessDir = path.join(codexDir, 'sessions');
    fs.mkdirSync(sessDir, { recursive: true });
    const rolloutPath = path.join(sessDir, 'rollout-1.jsonl');

    // Segment 1: total 1000 input (includes 800 cached) -> 200 uncached + 800 cache + 100 output
    // Segment 2 (compaction reset, lower total_tokens): 500 input (includes 300 cached) -> 200 uncached + 300 cache + 50 output
    const lines = [
      { timestamp: '2026-11-29T01:00:00Z', type: 'turn_context', payload: { model: 'gpt-6.2-astra' } },
      {
        timestamp: '2026-11-29T01:01:00Z',
        type: 'event_msg',
        payload: {
          type: 'token_count',
          info: {
            total_token_usage: {
              input_tokens: 1000,
              cached_input_tokens: 800,
              cache_write_input_tokens: 0,
              output_tokens: 100,
              reasoning_output_tokens: 40,
              total_tokens: 1100,
            },
          },
        },
      },
      {
        timestamp: '2026-11-29T01:05:00Z',
        type: 'event_msg',
        payload: {
          type: 'token_count',
          info: {
            total_token_usage: {
              input_tokens: 500,
              cached_input_tokens: 300,
              cache_write_input_tokens: 0,
              output_tokens: 50,
              reasoning_output_tokens: 10,
              total_tokens: 550,
            },
          },
        },
      },
    ];
    fs.writeFileSync(rolloutPath, lines.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8');

    const res = await scanCodex(env);
    assert.equal(res.uncachedInputTokens, 400);
    assert.equal(res.cacheReadTokens, 1100);
    assert.equal(res.outputTokens, 150);
    assert.equal(res.reasoningTokens, 50);
    assert.equal(res.totalTokens, 1650);

    // BOM + archived_sessions dedup via session_meta.payload.id + mixed-model turn delta attribution
    const liveMixed = path.join(sessDir, 'rollout-mixed.jsonl');
    const archDir = path.join(codexDir, 'archived_sessions');
    fs.mkdirSync(archDir, { recursive: true });
    const archDup = path.join(archDir, 'rollout-mixed.jsonl');
    const mixedContent = '\uFEFF' + [
      { timestamp: '2026-11-29T02:00:00Z', type: 'session_meta', payload: { id: 'sess-shared-1' } },
      { timestamp: '2026-11-29T02:00:01Z', type: 'turn_context', payload: { model: 'gpt-6.2-astra' } },
      { timestamp: '2026-11-29T02:01:00Z', type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 100, cached_input_tokens: 50, output_tokens: 20, total_tokens: 120 } } } },
      { timestamp: '2026-11-29T02:02:00Z', type: 'turn_context', payload: { model: 'gpt-6.2-sol' } },
      { timestamp: '2026-11-29T02:03:00Z', type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 300, cached_input_tokens: 150, output_tokens: 60, total_tokens: 360 } } } },
    ].map((x) => JSON.stringify(x)).join('\n') + '\n';
    fs.writeFileSync(liveMixed, mixedContent, 'utf8');
    fs.writeFileSync(archDup, mixedContent, 'utf8');

    const res2 = await scanCodex(env);
    // Original rollout-1 (1650) + ONLY 1 copy of rollout-mixed (360) = 2010
    assert.equal(res2.totalTokens, 2010);
    const solModel = res2.models.find((m) => m.rawModel === 'gpt-6.2-sol');
    assert.equal(solModel.uncachedInputTokens, 100);
    assert.equal(solModel.cacheReadTokens, 100);
    assert.equal(solModel.outputTokens, 40);
  } finally {
    cleanup();
  }
});

test('Hermes adapter deduplicates sessions already present in session_model_usage and recovers positive residual deltas', () => {
  const { root, env, cleanup } = makeTempEnv('ar_hermes_');
  try {
    const hDir = path.join(root, '.hermes');
    fs.mkdirSync(hDir, { recursive: true });
    const dbPath = path.join(hDir, 'state.db');
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE sessions (id TEXT PRIMARY KEY, model TEXT, source TEXT, started_at REAL, last_activity_at REAL, api_call_count INTEGER, input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER, cache_write_tokens INTEGER, reasoning_tokens INTEGER, actual_cost_usd REAL, estimated_cost_usd REAL);
      CREATE TABLE session_model_usage (session_id TEXT, model TEXT, billing_provider TEXT, api_call_count INTEGER, input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER, cache_write_tokens INTEGER, reasoning_tokens INTEGER, actual_cost_usd REAL, estimated_cost_usd REAL, last_seen REAL);
      INSERT INTO sessions VALUES ('s1', 'MiniMax-M3', 'cli', 1795900000, 1795900100, 3, 900, 150, 4000, 0, 0, 0, 0);
      INSERT INTO session_model_usage VALUES ('s1', 'MiniMax-M3', 'minimax-cn', 3, 1000, 200, 5000, 0, 0, 0, 0, 1795900100);
      INSERT INTO sessions VALUES ('s2', 'qwen3.6-plus', 'cli', 1795900200, 1795900300, 1, 500, 100, 0, 0, 0, 0, 0);
      INSERT INTO sessions VALUES ('s3', 'glm-5.3', 'cli', 1795900400, 1795900500, 2, 1200, 300, 0, 0, 0, 0, 0);
      INSERT INTO session_model_usage VALUES ('s3', 'glm-5.3', 'custom', 1, 1000, 200, 0, 0, 0, 0, 0, 1795900500);
    `);
    db.close();

    const res = scanHermes(env);
    // s1: uses session_model_usage (1000 in, 5000 cache, 200 out) without over-subtracting
    // s2: orphan (500 in, 100 out)
    // s3: 1000 in/200 out from session_model_usage + 200 in/100 out positive residual = 1200 in/300 out
    assert.equal(res.uncachedInputTokens, 2700);
    assert.equal(res.cacheReadTokens, 5000);
    assert.equal(res.outputTokens, 600);
    assert.equal(res.sessionsCount, 3);
  } finally {
    cleanup();
  }
});

test('Dreamina adapter extracts exact Seedance/Seedream credits with submit_id dedup and failed-task guard', () => {
  const { root, env, cleanup } = makeTempEnv('ar_dreamina_');
  try {
    const dDir = path.join(root, '.dreamina_cli');
    fs.mkdirSync(dDir, { recursive: true });
    const dbPath = path.join(dDir, 'tasks.db');
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE aigc_task (submit_id TEXT, gen_task_type TEXT, gen_status TEXT, commerce_info TEXT, request TEXT, create_time REAL);
      INSERT INTO aigc_task VALUES ('sub-1', 'multimodal2video', 'success', '{"credit_count":640,"triplets":[{"benefit_type":"seedance_25_1080p_output"}]}', '{"url":"/dreamina/cli/v1/video_generate","body":"{}"}', 1795900000);
      INSERT INTO aigc_task VALUES ('sub-1', 'multimodal2video', 'success', '{"credit_count":640,"triplets":[{"benefit_type":"seedance_25_1080p_output"}]}', '{"url":"/dreamina/cli/v1/video_generate","body":"{}"}', 1795900000);
      INSERT INTO aigc_task VALUES ('sub-2', 'text2image', 'success', '{"credit_count":8,"triplets":[{"benefit_type":"image_basic_v50_pro_2k"}]}', '{"url":"/dreamina/cli/v1/image_generate","body":"{}"}', 1795900100);
      INSERT INTO aigc_task VALUES ('sub-3', 'text2image', 'failed', '{"credit_count":8,"triplets":[{"benefit_type":"image_basic_v50_pro_2k"}]}', '{"url":"/dreamina/cli/v1/image_generate","body":"{}"}', 1795900200);
    `);
    db.close();

    const res = scanDreamina(env);
    assert.equal(res.precision, 'logged_credits');
    assert.equal(res.totalTokens, 0);
    assert.equal(res.tasksCount, 3);
    assert.equal(res.creditsUsed, 648);
  } finally {
    cleanup();
  }
});

test('14-day Pro trial and a signed buyout use identical public entitlement checks', async () => {
  const { root, cleanup } = makeTempEnv('ar_license_');
  try {
    const t0 = Date.UTC(2026, 10, 30, 0, 0, 0);
    let now = t0;
    const fingerprint = 'ar-0123456789abcdef';
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const pubPem = publicKey.export({ type: 'spki', format: 'pem' });
    const manager = createLicenseManager({ stateDir: root, fingerprint, trustedPublicKeyPem: pubPem, clock: () => now });
    const trial = manager.getStatus();
    assert.equal(trial.tier, 'pro_trial');
    assert.equal(trial.active, true);
    assert.equal(trial.daysRemaining, 14);

    now += 14 * 86400_000;
    assert.equal(manager.getStatus().tier, 'community_free');
    assert.equal(manager.getStatus().active, false);

    const claims = {
      id: 'fixture-order', product: 'agent-usage-radar', iss: 'kestrel-devtools',
      tier: 'pro_buyout', iat: new Date(now).toISOString(), exp: null, fingerprint,
    };
    const token = issueOfflineSignedToken(claims, privateKey);
    assert.equal(verifyOfflineSignedToken(token, pubPem, { nowMs: now, fingerprint }).valid, true);
    assert.equal((await manager.activate(token)).tier, 'pro_licensed');

    now += 30 * 86400_000;
    const licensed = manager.getStatus();
    assert.equal(licensed.tier, 'pro_licensed');
    assert.equal(licensed.active, true);
  } finally {
    cleanup();
  }
});

test('Pricing catalog correctly values cache savings for MiniMax-M3 & DeepSeek V4', () => {
  const cat = loadPricingCatalog();
  const est = estimateTokenCost('MiniMax-M3', {
    uncachedInputTokens: 1_000_000,
    cacheReadTokens: 10_000_000,
    outputTokens: 1_000_000,
  }, cat);
  assert.equal(est.provider, 'MiniMax');
  assert.ok(est.actualUsd > 0 && est.cacheSavedUsd > est.actualUsd);
});
