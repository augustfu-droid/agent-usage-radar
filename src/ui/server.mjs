/** Loopback UI. GET serves a snapshot; only an authenticated same-origin POST rescans. */
import http from 'node:http';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { runFullScan } from '../engine/scan-all.mjs';
import { loadOrInitLicenseState } from '../license/trial-and-buyout.mjs';
import { renderHtmlDashboard, dashboardCsp } from '../report/html-dashboard.mjs';
import { projectPublicReport, publicLicenseStatus } from '../utils/sanitize.mjs';

function openBrowser(url) {
  if (process.platform === 'win32') execFile('rundll32.exe', ['url.dll,FileProtocolHandler', url], { windowsHide: true }, () => {});
  else execFile(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], () => {});
}
const error = (code) => Object.assign(new Error(code), { code });
export async function startUiServer({ port = 7788, includeWsl = true, open = true,
  scan = runFullScan, getLicense = loadOrInitLicenseState, clock = Date.now, refreshIntervalMs = 60_000 } = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535 || !Number.isFinite(refreshIntervalMs) || refreshIntervalMs < 0) throw error('UI_CONFIG_INVALID');
  let cache, scanning = null, lastRefresh = -Infinity;
  const refreshToken = crypto.randomBytes(32).toString('hex');
  function authorized() {
    const status = getLicense();
    if (!status?.active) throw error('LICENSE_REQUIRED');
    return status;
  }
  async function refresh() {
    authorized();
    if (scanning) throw error('REFRESH_BUSY');
    if (clock() - lastRefresh < refreshIntervalMs) throw error('REFRESH_RATE_LIMITED');
    lastRefresh = clock();
    scanning = Promise.resolve().then(() => scan({ includeWsl, persistLedger: true }))
      .then((report) => { const license = authorized(); cache = projectPublicReport({ ...report, license: publicLicenseStatus(license) }); return cache; })
      .finally(() => { scanning = null; });
    return scanning;
  }
  // Starting the local command is the explicit initial scan. No HTTP read triggers work.
  try { await refresh(); } catch (e) { throw error(e.code === 'LICENSE_REQUIRED' ? 'LICENSE_REQUIRED' : 'SCAN_FAILED'); }
  const server = http.createServer({ maxHeaderSize: 8192, headersTimeout: 5000, requestTimeout: 10000 }, (req, res) => {
    const send = (status, body, contentType = 'text/plain; charset=utf-8', extra = {}) => {
      res.writeHead(status, { 'content-type': contentType, 'cache-control': 'no-store',
        'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin',
        'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY', ...extra }); res.end(body);
    };
    void (async () => {
      const boundPort = server.address().port;
      const hosts = new Set([`127.0.0.1:${boundPort}`, `localhost:${boundPort}`]);
      const host = req.headers.host;
      if (typeof host !== 'string' || !hosts.has(host)) return send(403, 'REQUEST_FORBIDDEN');
      const origin = `http://${host}`;
      if ((req.headers.origin && req.headers.origin !== origin)
        || (req.headers['sec-fetch-site'] && !['same-origin', 'none'].includes(req.headers['sec-fetch-site']))) return send(403, 'REQUEST_FORBIDDEN');
      let url;
      try {
        if (typeof req.url !== 'string' || !/^\/(?!\/)/.test(req.url) || req.url.includes('\\') || /[\u0000-\u0020]/.test(req.url)) throw error('REQUEST_INVALID');
        url = new URL(req.url, origin);
        if (url.origin !== origin || url.search || url.hash) throw error('REQUEST_INVALID');
      } catch { return send(400, 'REQUEST_INVALID'); }
      const license = authorized();
      if (url.pathname === '/api/refresh') {
        if (req.method !== 'POST') return send(405, 'METHOD_NOT_ALLOWED', undefined, { allow: 'POST' });
        if (req.headers.origin !== origin || req.headers['x-radar-refresh'] !== refreshToken) return send(403, 'REQUEST_FORBIDDEN');
        if (req.headers['transfer-encoding'] || (req.headers['content-length'] && req.headers['content-length'] !== '0')) return send(400, 'REQUEST_INVALID');
        await refresh(); return send(200, '{"ok":true}', 'application/json; charset=utf-8');
      }
      if (req.method !== 'GET') return send(405, 'METHOD_NOT_ALLOWED', undefined, { allow: 'GET' });
      const report = projectPublicReport({ ...cache, license: publicLicenseStatus(license) });
      if (url.pathname === '/' || url.pathname === '/index.html') {
        const html = renderHtmlDashboard(report, { refreshToken });
        return send(200, html, 'text/html; charset=utf-8', { 'content-security-policy': dashboardCsp(html) });
      }
      if (url.pathname === '/api/report.json') return send(200, JSON.stringify(report), 'application/json; charset=utf-8');
      return send(404, 'NOT_FOUND');
    })().catch((e) => {
      if (res.headersSent) { res.end(); return; }
      const code = e?.code;
      if (code === 'LICENSE_REQUIRED') send(403, 'LICENSE_REQUIRED');
      else if (code === 'REFRESH_BUSY' || code === 'REFRESH_RATE_LIMITED') send(429, 'REFRESH_RATE_LIMITED', undefined, { 'retry-after': String(Math.max(1, Math.ceil(refreshIntervalMs / 1000))) });
      else send(500, 'OPERATION_FAILED');
    });
  });
  server.maxRequestsPerSocket = 100;
  server.on('clientError', (_err, socket) => { if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  const url = `http://127.0.0.1:${server.address().port}/`;
  console.log(`Agent Usage Radar UI running at ${url} (Ctrl+C to stop)`);
  if (open) openBrowser(url);
  return { server, url };
}
