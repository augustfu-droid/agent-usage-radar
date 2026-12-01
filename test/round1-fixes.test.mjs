import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { createToolAccumulator } from '../src/adapters/_base.mjs';
import { scanCodex } from '../src/adapters/codex.mjs';
import { persistToolSnapshots } from '../src/ledger/history-ledger.mjs';
import { validateCatalog, loadPricingCatalog, estimateTokenCost } from '../src/pricing/catalog.mjs';

function tmp(prefix) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  return { root, done: () => fs.rmSync(root, { recursive: true, force: true }) };
}
const envFor = (root) => ({ envId: 'host', isWsl: false, homeDir: root, appData: '', localAppData: '', configRoots: [] });

test('accumulator ignores NaN/negative values and keeps valid usage', () => {
  const acc = createToolAccumulator({ toolId: 't', toolName: 'T', category: 'cli' });
  acc.addUsage({ model: 'm', uncachedInput: 7 });
  acc.addUsage({ model: 'm', uncachedInput: Number.NaN, output: -5 });
  const r = acc.finalize();
  assert.equal(r.totalTokens, 7);
  assert.equal(r.models.length, 1);
  assert.ok(r.invalidValueCount >= 1);
  assert.ok(Number.isFinite(r.totalTokens));
});

test('model label with a user-style path is sanitized before it can reach ledger or reports', () => {
  const acc = createToolAccumulator({ toolId: 't', toolName: 'T', category: 'cli' });
  acc.addUsage({ model: 'C:\\Users\\SomeoneReal\\secret@example.com', uncachedInput: 1 });
  const label = acc.finalize().models[0].rawModel;
  assert.doesNotMatch(label, /SomeoneReal|example\.com/);
});

test('Codex: cross-day usage splits per day and a complete archive beats an incomplete copy', async () => {
  const { root, done } = tmp('ar_cx_');
  try {
    const sess = path.join(root, '.codex', 'sessions');
    const arch = path.join(root, '.codex', 'archived_sessions');
    fs.mkdirSync(sess, { recursive: true });
    fs.mkdirSync(arch, { recursive: true });
    const ev = (ts, i, c, o, t) => ({ timestamp: ts, type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: i, cached_input_tokens: c, output_tokens: o, total_tokens: t } } } });
    const meta = { timestamp: '2026-11-28T00:00:00Z', type: 'session_meta', payload: { id: 'S1' } };
    const ctx = { timestamp: '2026-11-28T00:00:01Z', type: 'turn_context', payload: { model: 'gpt-6.2-sol' } };
    const partial = [meta, ctx, ev('2026-11-28T10:00:00Z', 100, 0, 20, 120)];
    const full = [meta, ctx, ev('2026-11-28T10:00:00Z', 100, 0, 20, 120), ev('2026-11-29T10:00:00Z', 300, 0, 60, 360)];
    fs.writeFileSync(path.join(sess, 'a.jsonl'), partial.map((x) => JSON.stringify(x)).join('\n') + '\n');
    fs.writeFileSync(path.join(arch, 'a.jsonl'), full.map((x) => JSON.stringify(x)).join('\n') + '\n');

    const r = await scanCodex(envFor(root));
    assert.equal(r.totalTokens, 360); // complete archive wins; not 120, not 480
    const d28 = r.days.find((d) => d.day === '2026-11-28');
    const d29 = r.days.find((d) => d.day === '2026-11-29');
    assert.equal(d28.uncachedInputTokens + d28.outputTokens, 120);
    assert.equal(d29.uncachedInputTokens + d29.outputTokens, 240);
  } finally { done(); }
});

test('Codex: aggregate-only thread stays unsplit instead of invented 14/85/1 ratios', async () => {
  const { root, done } = tmp('ar_cu_');
  try {
    fs.mkdirSync(path.join(root, '.codex'), { recursive: true });
    const db = new DatabaseSync(path.join(root, '.codex', 'state_5.sqlite'));
    db.exec(`CREATE TABLE threads (id TEXT, rollout_path TEXT, tokens_used INTEGER, updated_at INTEGER, created_at INTEGER, model TEXT);
             INSERT INTO threads VALUES ('T1', '/gone.jsonl', 50, 1795900000, 1795900000, 'gpt-5.4');`);
    db.close();
    const r = await scanCodex(envFor(root));
    assert.equal(r.unsplitTokens, 50);
    assert.equal(r.cacheReadTokens, 0);
    assert.equal(r.totalTokens, 50);
  } finally { done(); }
});

test('Ledger: unidentified snapshots remain current-only without inferred rotation', () => {
  const { root, done } = tmp('ar_led_');
  try {
    const dbPath = path.join(root, 'h.sqlite');
    const rec = (inp, out) => [{ toolId: 'x', envId: 'host', models: [{ rawModel: 'm', uncachedInputTokens: inp, outputTokens: out }] }];
    persistToolSnapshots(rec(100, 10), { dbPath });
    persistToolSnapshots(rec(100, 10), { dbPath }); // repeated scan: no inflation
    let res = persistToolSnapshots(rec(100, 10), { dbPath });
    assert.equal(res.coverage.status, 'partial');
    assert.equal(res.ledgerRows, 0);
    res = persistToolSnapshots(rec(40, 20), { dbPath }); // rotation: input fell 100 -> 40
    assert.equal(res.ledgerRows, 0);
    assert.equal(res.records[0].models[0].uncachedInputTokens, 40);
  } finally { done(); }
});

test('Catalog validation rejects empty/invalid feeds; mixed direct+estimated cost keeps both', () => {
  assert.ok(validateCatalog({ updatedAt: '2026-11-30', llmModels: {} }));
  assert.ok(validateCatalog({ updatedAt: 'x', llmModels: {} }));
  assert.equal(validateCatalog(loadPricingCatalog()), null);

  const cat = loadPricingCatalog();
  const exact = estimateTokenCost('gpt-6.2-sol', { uncachedInputTokens: 1_000_000 }, cat);
  assert.equal(exact.matchKind, 'exact');
  const fuzzy = estimateTokenCost('some-unknown-model-9', { uncachedInputTokens: 1_000_000 }, cat);
  assert.equal(fuzzy.matchKind, 'fallback');
  const mini = estimateTokenCost('gpt-5.4-mini', { uncachedInputTokens: 1_000_000 }, cat);
  assert.notEqual(mini.matchKind, 'exact'); // must be flagged, not presented as exact
});
