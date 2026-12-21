// Run on an empty macOS CI account, or manually on a Mac with an active trial/license.
// Never replaces the account's entitlement. Only fixed check names are printed.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { assertZeroPii } from '../src/utils/sanitize.mjs';

const exec = promisify(execFile);
const cli = fileURLToPath(new URL('../bin/main.mjs', import.meta.url));
const dir = await mkdtemp(path.join(os.tmpdir(), 'radar-cli-check-'));
const env = { ...process.env, AGENT_RADAR_HOME: dir };
const run = (args) => exec(process.execPath, [cli, ...args], { env, timeout: 120_000, maxBuffer: 4_000_000 });
const tokenFields = ['uncachedInputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'outputTokens', 'unsplitTokens'];

async function checkDashboard() {
  const port = 17788;
  const server = spawn(process.execPath, [cli, 'ui', '--port', String(port), '--no-open'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  const stopped = once(server, 'exit');
  const timer = setTimeout(() => server.kill(), 120_000);
  const url = 'http://127.0.0.1:' + port + '/';
  try {
    const lines = createInterface({ input: server.stdout });
    let ready = false;
    for await (const line of lines) {
      if (line.includes(url)) { ready = true; break; }
    }
    assert.ok(ready, 'The local dashboard must start');
    const page = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    assert.equal(page.status, 200);
    assert.match(await page.text(), /id="radar-data"/);
    const api = await fetch(new URL('api/report.json', url), { signal: AbortSignal.timeout(10_000) });
    assert.equal(api.status, 200);
    const report = await api.json();
    assert.equal(report.schemaVersion, 2);
    assert.ok(assertZeroPii(report, [os.userInfo().username]));
    console.log('PASS dashboard HTML and JSON over loopback');
  } finally {
    clearTimeout(timer);
    server.kill();
    await stopped;
  }
}

async function checkMcp() {
  const server = spawn(process.execPath, [cli, 'mcp'], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  const stopped = once(server, 'close');
  const timer = setTimeout(() => server.kill(), 20_000);
  const requests = [
    { jsonrpc: '2.0', id: 1, method: 'initialize' },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
  ];
  try {
    server.stdin.end(requests.map(req => JSON.stringify(req)).join('\n') + '\n');
    const replies = new Map();
    for await (const line of createInterface({ input: server.stdout })) {
      const reply = JSON.parse(line);
      replies.set(reply.id, reply.result);
    }
    assert.equal((await stopped)[0], 0);
    assert.equal(replies.get(1)?.serverInfo?.name, 'agent-usage-radar');
    assert.deepEqual(replies.get(2)?.tools?.map(t => t.name).sort(),
      ['check_daily_token_budget', 'forecast_monthly_budget', 'get_ai_usage_summary', 'get_model_cost_breakdown']);
    console.log('PASS MCP initialization and four advertised tools');
  } finally {
    clearTimeout(timer);
    server.kill();
  }
}

try {
  const { stdout: status } = await run(['status']);
  const license = JSON.parse(status);
  assert.ok(license.active, 'The normal OS account must have an active trial or license: ' + license.code);
  const { stdout } = await run(['scan']);
  assert.match(stdout, /Total Tokens/);
  assert.ok(assertZeroPii(stdout, [os.userInfo().username]));
  const json = path.join(dir, 'report.json'), html = path.join(dir, 'report.html');
  await run(['json', '--out', json]);
  await run(['html', '--out', html]);
  const report = JSON.parse(await readFile(json, 'utf8'));
  assert.ok(assertZeroPii(report, [os.userInfo().username]));
  const total = report.summary.totalTokens;
  assert.equal(total, tokenFields.reduce((n, field) => n + report.summary[field], 0));
  for (const items of [report.tools, report.vendors, report.models]) {
    assert.equal(total, items.reduce((n, item) => n + item.totalTokens, 0));
  }
  const markup = await readFile(html, 'utf8');
  assert.match(markup, /id="radar-data"/);
  assert.ok(assertZeroPii(markup, [os.userInfo().username]));
  console.log('PASS normal scan, JSON reconciliation, HTML export and privacy checks');
  await checkDashboard();
  await checkMcp();
} finally {
  await rm(dir, { recursive: true, force: true });
}
