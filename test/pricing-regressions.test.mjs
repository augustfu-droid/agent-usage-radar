import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { PRICE_FEED_SCHEMA_UNSUPPORTED, validateCatalog, loadPricingCatalog, syncPricingCatalog, getCachedPricesPath, matchModelPricing, estimateTokenCost, estimateCreditCost } from '../src/pricing/catalog.mjs';

const embedded = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../src/pricing/default-prices.json', import.meta.url)), 'utf8'));
const fresh = () => structuredClone(embedded);

test('pricing schema rejects coerced rates, nonfinite FX, invalid credit rates and wrong units', () => {
  assert.equal(validateCatalog(embedded), null);
  for (const v of [null, false, true, '', '1', NaN, Infinity, -1, {}, []]) {
    for (const field of ['inputPer1M', 'outputPer1M', 'cacheReadPer1M', 'cacheWritePer1M']) {
      const cat = fresh(); cat.llmModels['gpt-6.2-sol'][field] = v;
      assert.ok(validateCatalog(cat), `${field} ${String(v)}`);
    }
    const fx = fresh(); fx.usdToCny = v;
    assert.ok(validateCatalog(fx));
    const credit = fresh(); credit.aigcCredits.workbuddy_credits.creditUnitNative = v;
    assert.ok(validateCatalog(credit));
  }
  for (const mutate of [
    (c) => c.usdToCny = 0,
    (c) => c.updatedAt = '2026-02-30',
    (c) => c.llmModels['gpt-6.2-sol'].nativeCurrency = 'EUR',
    (c) => c.llmModels['gpt-6.2-sol'].billingUnit = 'credit',
    (c) => c.llmModels['gpt-6.2-sol'].aliases = ['gpt-6.2-astra'],
    (c) => c.aigcCredits.dreamina_jimeng.subtypes = { image: -1 },
    (c) => c.mediaModels['minimax-h3'].inputPer1M = 1,
    (c) => c.source = 'https://user:secret@example.invalid/prices',
  ]) { const cat = fresh(); mutate(cat); assert.ok(validateCatalog(cat)); }
  const zero = fresh(); zero.llmModels['gpt-6.2-sol'].inputPer1M = 0;
  assert.equal(validateCatalog(zero), null);
  assert.equal(estimateTokenCost('gpt-6.2-sol', { uncachedInputTokens: 10 }, zero).coverage, 'full');
});

test('only declared exact SKU aliases match; unknown and media usage have no token price', () => {
  assert.equal(matchModelPricing('openai/gpt-6.2-sol', embedded).kind, 'alias');
  assert.equal(matchModelPricing('MiniMax-M3', embedded).kind, 'exact');
  for (const id of ['gpt-5.4-mini', 'gpt-6.2-sol-2026-11-30', 'gpt-6.2-sol [priority]', 'claude-opus-unknown', 'random/gpt-6.2-sol', 'gpt-6-2-sol']) {
    const e = estimateTokenCost(id, { uncachedInputTokens: 100, outputTokens: 5 }, embedded);
    assert.equal(e.matchKind, 'fallback');
    assert.equal(e.coverage, 'none');
    assert.equal(e.unpricedTokens, 105);
    assert.equal(e.actualUsd, 0);
  }
  const h3 = estimateTokenCost('minimax-h3', { outputTokens: 100 }, embedded);
  assert.equal(h3.billingUnit, 'video_second');
  assert.equal(h3.coverage, 'none');
  assert.equal(h3.unpricedTokens, 100);
  assert.equal(estimateTokenCost('qwen4-plus', { outputTokens: 100 }, embedded).coverage, 'none');
});

test('known official errors are corrected and unpriced cache writes stay separate', () => {
  assert.equal(estimateTokenCost('gpt-5.4', { outputTokens: 1e6 }, embedded).actualUsd, 15);
  assert.equal(estimateTokenCost('gpt-6-astra', { uncachedInputTokens: 1e6, outputTokens: 1e6 }, embedded).actualUsd, 60);
  assert.equal(estimateTokenCost('gpt-6.1-terra', { cacheReadTokens: 1e6 }, embedded).actualUsd, .05);
  assert.equal(estimateTokenCost('minimax-m3', { cacheReadTokens: 1e6 }, embedded).actualUsd, .06);
  assert.equal(estimateTokenCost('deepseek-v4-pro', { cacheReadTokens: 1e6 }, embedded).actualUsd, .044);
  const p = estimateTokenCost('gpt-5.4', { uncachedInputTokens: 1e6, cacheReadTokens: 1e6, cacheWriteTokens: 300, unsplitTokens: 20 }, embedded);
  assert.equal(p.actualUsd, 2.75);
  assert.equal(p.coverage, 'partial');
  assert.equal(p.pricedTokens, 2e6);
  assert.equal(p.unpricedTokens, 320);
  assert.deepEqual(p.unpricedComponents, ['cacheWriteTokens', 'unsplitTokens']);
  assert.equal(p.cacheSavedUsd, 2.25);
  assert.equal(p.cacheSavingsCoverage, 'partial');
  for (const v of [null, true, '', '10', NaN, Infinity, -1, 1.5]) {
    const e = estimateTokenCost('gpt-5.4', { outputTokens: v }, embedded);
    assert.equal(e.invalidUsage, true);
    assert.equal(e.coverage, 'none');
    assert.equal(e.actualUsd, 0);
  }
});

test('native CNY is converted once, credits have no invented generic discount', () => {
  const cat = fresh();
  cat.usdToCny = 7;
  Object.assign(cat.llmModels['gpt-5.4'], { nativeCurrency: 'CNY', inputPer1M: 7, outputPer1M: 14 });
  assert.equal(estimateTokenCost('gpt-5.4', { uncachedInputTokens: 1e6, outputTokens: 1e6 }, cat).actualUsd, 3);
  for (const id of ['dreamina-jimeng', 'workbuddy', 'minimax-hailuo', 'unrecognized-product']) {
    const c = estimateCreditCost(id, 120, embedded);
    assert.equal(c.actualUsd, 0);
    assert.equal(c.coverage, 'none');
    assert.equal(c.unpricedCredits, 120);
  }
  Object.assign(cat.aigcCredits.workbuddy_credits, { pricingStatus: 'assumption', nativeCurrency: 'CNY', creditUnitNative: .7, priceSource: 'https://example.invalid/pricing', verifiedAt: '2026-11-30' });
  assert.equal(validateCatalog(cat), null);
  const c = estimateCreditCost('workbuddy', 10, cat);
  assert.equal(c.actualUsd, 1);
  assert.equal(c.pricedCredits, 10);
  assert.equal(c.coverage, 'full');
});

test('expired promotional rates are counted as unpriced', () => {
  const catalog = fresh();
  const model = catalog.llmModels['gpt-5.4'];
  model.effectiveThrough = '2026-12-01';
  const usage = { uncachedInputTokens: 1e6 };
  assert.equal(estimateTokenCost(model.id, usage, catalog, '2026-12-01').coverage, 'full');
  const after = estimateTokenCost(model.id, usage, catalog, '2026-12-02');
  assert.equal(after.actualUsd, 0);
  assert.equal(after.unpricedTokens, 1e6);
});

test('cache migration and atomic sync keep good revisions; mock transport never contacts a server', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-price-test-'));
  const before = process.env.AGENT_RADAR_HOME;
  process.env.AGENT_RADAR_HOME = root;
  try {
    const file = getCachedPricesPath();
    const legacy = fresh(); legacy.schemaVersion = 1; legacy.updatedAt = embedded.updatedAt;
    legacy.llmModels['gpt-6.2-sol'].cacheReadPer1M = .2;
    fs.writeFileSync(file, JSON.stringify(legacy));
    assert.equal(loadPricingCatalog()._sourceType, 'embedded');
    assert.equal(loadPricingCatalog().llmModels['gpt-6.2-sol'].cacheReadPer1M, .1);
    assert.equal(JSON.parse(fs.readFileSync(file)).schemaVersion, 1); // load is read-only
    const conflict = fresh(); conflict.llmModels['gpt-6.2-sol'].cacheReadPer1M = .2;
    fs.writeFileSync(file, JSON.stringify(conflict));
    assert.equal(loadPricingCatalog()._sourceType, 'embedded');
    const next = fresh(); next.revision++;
    let response = next;
    t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify(response)));
    await syncPricingCatalog('https://example.invalid/prices');
    assert.equal(loadPricingCatalog().revision, next.revision);
    const goodBytes = fs.readFileSync(file, 'utf8');
    response = legacy;
    await assert.rejects(syncPricingCatalog('https://example.invalid/prices'), { code: PRICE_FEED_SCHEMA_UNSUPPORTED });
    assert.equal(fs.readFileSync(file, 'utf8'), goodBytes);
    response = fresh(); response.revision = next.revision + 1; response.usdToCny = null;
    await assert.rejects(syncPricingCatalog('https://example.invalid/prices'), /Rejected/);
    assert.equal(fs.readFileSync(file, 'utf8'), goodBytes);
    response = fresh();
    await assert.rejects(syncPricingCatalog('https://example.invalid/prices'), /stale/);
    assert.equal(fs.readFileSync(file, 'utf8'), goodBytes);
    response = next;
    assert.equal((await syncPricingCatalog('https://example.invalid/prices')).unchanged, true);
    // Simulate a platform rename failure; the existing bytes and cleanup survive.
    response = fresh(); response.revision = next.revision + 1;
    const rename = t.mock.method(fs, 'renameSync', () => { throw new Error('synthetic rename failure'); });
    await assert.rejects(syncPricingCatalog('https://example.invalid/prices'), /synthetic rename/);
    rename.mock.restore();
    assert.equal(fs.readFileSync(file, 'utf8'), goodBytes);
    assert.deepEqual(fs.readdirSync(root).sort(), ['model-prices-lock.sqlite', 'model-prices.json']);
    // The preceding writer can exit with an open transaction. Its OS lock is released.
    const lockDb = path.join(root, 'model-prices-lock.sqlite');
    const writer = spawnSync(process.execPath, ['-e',
      "const { DatabaseSync } = require('node:sqlite'); const lock = new DatabaseSync(process.argv[1]); lock.exec('BEGIN IMMEDIATE'); process.exit(7);",
      lockDb], { stdio: 'ignore' });
    assert.equal(writer.status, 7);
    response = fresh();
    response.revision = next.revision + 1;
    const recovered = await syncPricingCatalog('https://example.invalid/prices');
    assert.equal(recovered.revision, response.revision);
    assert.deepEqual(fs.readdirSync(root).sort(), ['model-prices-lock.sqlite', 'model-prices.json']);
  } finally {
    if (before === undefined) delete process.env.AGENT_RADAR_HOME; else process.env.AGENT_RADAR_HOME = before;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('verified Antigravity effort aliases and Claude legacy usage retain their model prices', () => {
  const usage = { uncachedInputTokens: 1e6, outputTokens: 1e6, cacheReadTokens: 1e6 };
  const neon = estimateTokenCost('gemini-4-neon-xhigh', usage, embedded);
  assert.equal(neon.matchKind, 'alias');
  assert.equal(neon.matchedId, 'gemini-4-neon');
  assert.equal(neon.actualUsd, 18.15);
  assert.equal(estimateTokenCost('gemini-4-neon-unlisted', usage, embedded).coverage, 'none');
  assert.equal(estimateTokenCost('claude-opus-4-8', usage, embedded).actualUsd, 30.5);
});

test('published regular rates take effect after promotional end dates', () => {
  const usage = { uncachedInputTokens: 1e6, outputTokens: 1e6, cacheReadTokens: 1e6 };
  for (const id of ['gemini-4-carbon', 'gemini-4-argon']) {
    assert.equal(estimateTokenCost(id, usage, embedded, '2026-11-30').actualUsd, 12.1);
    assert.equal(estimateTokenCost(id, usage, embedded, '2026-12-01').actualUsd, 24.2);
  }
  assert.equal(estimateTokenCost('gemini-3.8-flash', usage, embedded, '2026-12-31').actualUsd, 4.575);
  assert.equal(estimateTokenCost('gemini-3.8-flash', usage, embedded, '2027-01-01').actualUsd, 9.15);

  const invalid = fresh();
  invalid.llmModels['gemini-4-carbon'].nextRates.effectiveFrom = '2026-11-30';
  assert.equal(validateCatalog(invalid), 'bad next rates');
  invalid.llmModels['gemini-4-carbon'].nextRates.effectiveFrom = '2026-12-01';
  invalid.llmModels['gemini-4-carbon'].nextRates.cacheReadPer1M = null;
  assert.equal(validateCatalog(invalid), 'bad next rates');
});

test('unsplit usage has no rate and older cache-write rates do not carry forward', () => {
  const cat = fresh();
  const model = cat.llmModels['gemini-4-carbon'];
  model.cacheWritePer1M = 1;
  model.undefined = 99;
  const usage = { uncachedInputTokens: 1e6, cacheWriteTokens: 1e6, unsplitTokens: 1e6 };
  assert.equal(estimateTokenCost(model.id, usage, cat, '2026-11-30').unpricedTokens, 1e6);
  const result = estimateTokenCost(model.id, usage, cat, '2026-12-01');
  assert.equal(result.actualUsd, 4);
  assert.equal(result.unpricedTokens, 2e6);
  assert.deepEqual(result.unpricedComponents, ['cacheWriteTokens', 'unsplitTokens']);
});
