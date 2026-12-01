import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startUiServer } from '../src/ui/server.mjs';

test('in-process dashboard keeps the last snapshot readable during a refresh', async t => {
  const port = 17789, host = '127.0.0.1:' + port;
  t.mock.method(http.Server.prototype, 'listen', function (...args) {
    queueMicrotask(args.at(-1));
    return this;
  });
  t.mock.method(http.Server.prototype, 'address', () => ({ port }));
  let finishScan;
  let tokenCount = 10;
  const { server } = await startUiServer({
    open: false, port, refreshIntervalMs: 0,
    getLicense: () => ({ active: true, tier: 'pro_trial' }),
    scan: async () => {
      if (tokenCount > 10) await new Promise(resolve => { finishScan = resolve; });
      return { summary: { totalTokens: tokenCount } };
    },
  });
  function request(method, url, headers = {}) {
    return new Promise(resolve => {
      let status;
      server.emit('request', { method, url, headers: { host, ...headers } }, {
        writeHead(code) { status = code; },
        end(body) { resolve({ status, body }); },
      });
    });
  }

  const page = await request('GET', '/');
  assert.equal(page.status, 200);
  const token = page.body.match(/'x-radar-refresh':'([a-f0-9]{64})'/)[1];
  const headers = { origin: 'http://' + host, 'x-radar-refresh': token };
  tokenCount = 20;
  const pending = request('POST', '/api/refresh', headers);
  const busy = await request('POST', '/api/refresh', headers);
  assert.equal(busy.status, 429);
  const previous = await request('GET', '/api/report.json');
  assert.equal(JSON.parse(previous.body).summary.totalTokens, 10);
  finishScan();
  assert.equal((await pending).status, 200);
  const updated = await request('GET', '/api/report.json');
  assert.equal(JSON.parse(updated.body).summary.totalTokens, 20);
});
