import crypto from 'node:crypto';
import { projectPublicReport } from '../utils/sanitize.mjs';
import { loadLocalThemePacks, validateThemePack } from '../themes/theme-packs.mjs';
const CSP = '<!--RADAR_CSP-->';
export function dashboardCsp(html) {
  const hashes = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) =>
    `'sha256-${crypto.createHash('sha256').update(m[1]).digest('base64')}'`);
  return `default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; style-src 'unsafe-inline'; script-src ${hashes.join(' ')}; img-src data:; connect-src 'self';`;
}

function safeJsonEmbed(obj) {
  return JSON.stringify(obj)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029")
    .replace(/<\/script/gi, "<\\/script");
}

export function renderHtmlDashboard(report, { refreshToken, customThemes } = {}) {
  const data = safeJsonEmbed(projectPublicReport(report));
  const rawPacks = Array.isArray(customThemes) ? customThemes : loadLocalThemePacks();
  const safePacks = safeJsonEmbed(rawPacks.map(validateThemePack).filter(Boolean));
  if (refreshToken !== undefined && !/^[a-f0-9]{64}$/.test(refreshToken)) throw new Error('UI_CONFIG_INVALID');
  const fabBottom = refreshToken ? '66px' : '20px';
  const drawerBottom = refreshToken ? '114px' : '68px';

  let html = `<!DOCTYPE html>
<html lang="zh" data-lang="zh" data-currency="usd" data-theme="auto" data-fx="none">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
${CSP}
<title>Token Radar · FinOps Dashboard</title>
<style>
:root{
  --bg:#0b0f19; --card:#121a2b; --card2:#0f1626; --border:#22304a;
  --cyan:#38bdf8; --green:#22c55e; --amber:#f59e0b; --purple:#a855f7;
  --text:#e6edf7; --muted:#8ba0bf; --dim:#5b6f8c;
  --radius:14px;
  --g1:rgba(56,189,248,.11); --g2:rgba(168,85,247,.11); --g3:rgba(34,197,94,.08);
  --shadow:0 8px 30px rgba(0,0,0,.35);
}
@media (prefers-color-scheme: light){
  html[data-theme="auto"]{
    --bg:#f4f7fb; --card:#ffffff; --card2:#eef3f9; --border:#d5dfec;
    --cyan:#0284c7; --green:#16a34a; --amber:#d97706; --purple:#7c3aed;
    --text:#0f172a; --muted:#475569; --dim:#64748b;
    --g1:rgba(2,132,199,.08); --g2:rgba(124,58,237,.07); --g3:rgba(22,163,74,.06);
    --shadow:0 8px 26px rgba(15,23,42,.08);
  }
}
html[data-theme="light"]{
  --bg:#f4f7fb; --card:#ffffff; --card2:#eef3f9; --border:#d5dfec;
  --cyan:#0284c7; --green:#16a34a; --amber:#d97706; --purple:#7c3aed;
  --text:#0f172a; --muted:#475569; --dim:#64748b;
  --g1:rgba(2,132,199,.08); --g2:rgba(124,58,237,.07); --g3:rgba(22,163,74,.06);
  --shadow:0 8px 26px rgba(15,23,42,.08);
}
html[data-theme="cyberpunk"]{
  --bg:#070312; --card:#120826; --card2:#0b0419; --border:#3f1869;
  --cyan:#00f5d4; --green:#39ff14; --amber:#fcee0a; --purple:#ff2a85;
  --text:#f8f4ff; --muted:#c4a8e8; --dim:#8463b3;
  --radius:10px;
  --g1:rgba(0,245,212,.14); --g2:rgba(255,42,133,.16); --g3:rgba(252,238,10,.08);
  --shadow:0 0 28px rgba(255,42,133,.18);
}
html[data-theme="anime-sky"]{
  --bg:#10132e; --card:#181e45; --card2:#131738; --border:#35407c;
  --cyan:#60a5fa; --green:#34d399; --amber:#fde047; --purple:#f472b6;
  --text:#f5f7ff; --muted:#b8c3f0; --dim:#7c8ac7;
  --radius:16px;
  --g1:rgba(96,165,250,.18); --g2:rgba(244,114,182,.16); --g3:rgba(253,224,71,.10);
  --shadow:0 10px 30px rgba(16,19,46,.45);
}
html[data-theme="sakura-moe"]{
  --bg:#fff5f9; --card:#ffffff; --card2:#ffeaf2; --border:#f7c5da;
  --cyan:#ec4899; --green:#10b981; --amber:#f59e0b; --purple:#a855f7;
  --text:#3b182c; --muted:#864b6b; --dim:#b37a99;
  --radius:18px;
  --g1:rgba(244,114,182,.16); --g2:rgba(192,132,252,.14); --g3:rgba(251,191,36,.10);
  --shadow:0 10px 28px rgba(236,72,153,.12);
}
html[data-theme="guofeng-ink"]{
  --bg:#faf5ea; --card:#fffdf8; --card2:#f3ead8; --border:#dfd0b4;
  --cyan:#2a8c76; --green:#3d7a5a; --amber:#b8860b; --purple:#c24136;
  --text:#2c241b; --muted:#6e5e4b; --dim:#9b8b76;
  --radius:12px;
  --g1:rgba(42,140,118,.10); --g2:rgba(194,65,54,.09); --g3:rgba(184,134,11,.08);
  --shadow:0 8px 26px rgba(44,36,27,.09);
}
html[data-theme="tang-gold"]{
  --bg:#1c0c12; --card:#2a121b; --card2:#220e16; --border:#592737;
  --cyan:#f5c451; --green:#34d399; --amber:#fb923c; --purple:#f43f5e;
  --text:#fdf4e7; --muted:#d9b8a8; --dim:#9d7668;
  --radius:14px;
  --g1:rgba(245,196,81,.15); --g2:rgba(244,63,94,.16); --g3:rgba(251,146,60,.10);
  --shadow:0 10px 30px rgba(0,0,0,.45);
}
html[data-theme="versailles-rose"]{
  --bg:#fbf6f1; --card:#ffffff; --card2:#f6ece4; --border:#e4cfc0;
  --cyan:#9f2b48; --green:#2f7a62; --amber:#b68d40; --purple:#5c4b8a;
  --text:#2f1d24; --muted:#785863; --dim:#a68892;
  --radius:16px;
  --g1:rgba(159,43,72,.10); --g2:rgba(182,141,64,.12); --g3:rgba(92,75,138,.08);
  --shadow:0 10px 28px rgba(159,43,72,.10);
}
html[data-theme="nordic-aurora"]{
  --bg:#0d1522; --card:#142136; --card2:#101a2b; --border:#273e61;
  --cyan:#7dd3fc; --green:#34d399; --amber:#fcd34d; --purple:#e879f9;
  --text:#f0f7ff; --muted:#9bb5d4; --dim:#647fa3;
  --radius:16px;
  --g1:rgba(125,211,252,.16); --g2:rgba(232,121,249,.14); --g3:rgba(52,211,153,.13);
  --shadow:0 10px 30px rgba(0,0,0,.42);
}
html[data-theme="matcha-zen"]{
  --bg:#f3f7f0; --card:#ffffff; --card2:#e7f0e2; --border:#c8dcc0;
  --cyan:#2f6f4e; --green:#15803d; --amber:#c98a2e; --purple:#d9778b;
  --text:#1d2e22; --muted:#516b58; --dim:#7c9482;
  --radius:16px;
  --g1:rgba(47,111,78,.10); --g2:rgba(217,119,139,.09); --g3:rgba(201,138,46,.07);
  --shadow:0 8px 24px rgba(29,46,34,.08);
}
html[data-theme="vaporwave"]{
  --bg:#14092a; --card:#211042; --card2:#190c33; --border:#4c2585;
  --cyan:#00f0ff; --green:#2ee6a6; --amber:#ffd166; --purple:#ff6b9d;
  --text:#fdf2ff; --muted:#d2b4f2; --dim:#8f6cb8;
  --radius:12px;
  --g1:rgba(0,240,255,.15); --g2:rgba(255,107,157,.18); --g3:rgba(255,209,102,.10);
  --shadow:0 0 28px rgba(255,107,157,.18);
}
*{box-sizing:border-box}
html,body{margin:0;padding:0}
body{
  background:
    radial-gradient(1200px 600px at 10% -10%, var(--g1), transparent 60%),
    radial-gradient(1000px 500px at 90% 0%, var(--g2), transparent 55%),
    radial-gradient(900px 500px at 50% 110%, var(--g3), transparent 60%),
    var(--bg);
  color:var(--text);
  font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,"PingFang SC","Microsoft YaHei",sans-serif;
  font-size:14px; line-height:1.5; min-height:100vh;
  -webkit-font-smoothing:antialiased;
  transition:background-color .2s ease,color .2s ease;
}
html[data-fx="scanlines"] body::after{
  content:"";position:fixed;inset:0;pointer-events:none;z-index:2;
  background:repeating-linear-gradient(0deg,rgba(255,255,255,.025) 0 1px,transparent 1px 4px);
}
html[data-fx="sparkles"] body::after{
  content:"";position:fixed;inset:0;pointer-events:none;z-index:1;opacity:.45;
  background-image:
    radial-gradient(2px 2px at 14% 22%, #fff, transparent),
    radial-gradient(2px 2px at 32% 68%, var(--amber), transparent),
    radial-gradient(2.5px 2.5px at 78% 18%, var(--purple), transparent),
    radial-gradient(2px 2px at 88% 74%, var(--cyan), transparent),
    radial-gradient(1.5px 1.5px at 54% 40%, #fff, transparent);
}
html[data-fx="sakura"] body::after{
  content:"";position:fixed;inset:0;pointer-events:none;z-index:1;opacity:.38;
  background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160' viewBox='0 0 160 160'%3E%3Cg fill='%23f472b6' fill-opacity='0.35'%3E%3Cpath d='M28 24c6-8 14-4 10 4-4 7-14 6-10-4z'/%3E%3Cpath d='M122 52c7-7 13-1 8 6-5 6-14 3-8-6z'/%3E%3Cpath d='M68 118c6-8 14-3 9 5-4 7-14 5-9-5z'/%3E%3C/g%3E%3C/svg%3E");
}
html[data-fx="grid"] body::after{
  content:"";position:fixed;inset:0;pointer-events:none;z-index:1;opacity:.25;
  background-image:linear-gradient(var(--border) 1px,transparent 1px),linear-gradient(90deg,var(--border) 1px,transparent 1px);
  background-size:36px 36px;
}
html[data-fx="ink"] body::after{
  content:"";position:fixed;inset:0;pointer-events:none;z-index:1;opacity:.28;
  background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='220' height='220' viewBox='0 0 220 220'%3E%3Cg fill='none' stroke='%23c24136' stroke-opacity='0.22' stroke-width='1.5'%3E%3Ccircle cx='170' cy='46' r='16'/%3E%3Cpath d='M32 180 Q75 130 120 155 T200 110' stroke='%232a8c76'/%3E%3C/g%3E%3Ccircle cx='164' cy='40' r='3' fill='%23c24136' fill-opacity='0.28'/%3E%3Ccircle cx='176' cy='50' r='2.5' fill='%23c24136' fill-opacity='0.24'/%3E%3C/svg%3E");
}
.wrap{position:relative;z-index:3;max-width:1360px;margin:0 auto;padding:20px 22px 84px}
.topbar{
  position:sticky;top:0;z-index:50;
  display:flex;align-items:center;gap:14px;flex-wrap:wrap;
  padding:14px 18px;margin:0 0 22px;
  background:color-mix(in srgb, var(--card) 84%, transparent);
  backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);
  border:1px solid var(--border);border-radius:var(--radius);
  box-shadow:var(--shadow);
}
.theme-fab{
  position:fixed;right:20px;bottom:${fabBottom};z-index:62;
  padding:9px 16px;border-radius:999px;
  background:color-mix(in srgb, var(--card) 94%, transparent);
  color:var(--text);border:1px solid var(--border);
  font-size:12.5px;font-weight:700;cursor:pointer;
  box-shadow:var(--shadow);backdrop-filter:blur(12px);
  display:inline-flex;align-items:center;gap:6px;transition:transform .14s ease,border-color .14s ease;
}
.theme-fab:hover{transform:translateY(-1px);border-color:var(--cyan)}
.theme-drawer{
  position:fixed;right:20px;bottom:${drawerBottom};z-index:65;
  width:316px;max-width:calc(100vw - 32px);max-height:72vh;overflow-y:auto;
  background:color-mix(in srgb, var(--card) 96%, transparent);
  border:1px solid var(--border);border-radius:var(--radius);
  box-shadow:var(--shadow);backdrop-filter:blur(16px);
  padding:14px;display:flex;flex-direction:column;gap:10px;
}
.theme-drawer[hidden]{display:none}
.td-head{display:flex;align-items:center;justify-content:space-between;font-weight:700;font-size:13px}
.td-close{appearance:none;border:0;background:transparent;color:var(--muted);cursor:pointer;font-size:15px;padding:2px 6px}
.td-close:hover{color:var(--text)}
.td-list{display:grid;gap:7px}
.td-item{
  display:flex;align-items:center;gap:9px;width:100%;
  background:var(--card2);border:1px solid var(--border);border-radius:10px;
  padding:8px 10px;cursor:pointer;color:var(--text);font-family:inherit;font-size:12.5px;text-align:left;
  transition:border-color .15s ease,transform .12s ease;
}
.td-item:hover{border-color:var(--cyan)}
.td-item.active{border-color:var(--cyan);box-shadow:0 0 0 1px var(--cyan) inset}
.td-swatches{display:inline-flex;gap:3px;flex-shrink:0}
.td-sw{width:11px;height:11px;border-radius:50%;border:1px solid rgba(128,128,128,.35)}
.td-name{flex:1;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.td-del{appearance:none;border:0;background:transparent;color:var(--muted);cursor:pointer;font-size:13px;padding:0 4px}
.td-del:hover{color:#ef4444}
.td-actions{display:flex;gap:8px;padding-top:4px;border-top:1px solid var(--border)}
.td-actions button{
  flex:1;appearance:none;font-family:inherit;cursor:pointer;
  background:var(--card2);border:1px solid var(--border);color:var(--text);
  padding:7px 8px;border-radius:9px;font-size:11.5px;font-weight:600;
}
.td-actions button:hover{border-color:var(--cyan);color:var(--cyan)}
.td-msg{font-size:11px;color:var(--muted)}
.brand{display:flex;align-items:center;gap:10px;font-weight:700;letter-spacing:.3px}
.brand .dot{width:10px;height:10px;border-radius:50%;background:var(--cyan);box-shadow:0 0 12px var(--cyan)}
.brand small{color:var(--muted);font-weight:500;font-size:12px}
.spacer{flex:1}
.seg{display:inline-flex;background:var(--card2);border:1px solid var(--border);border-radius:999px;padding:3px;gap:2px}
.seg button{
  appearance:none;border:0;background:transparent;color:var(--muted);
  padding:6px 14px;border-radius:999px;cursor:pointer;font-size:12.5px;font-weight:600;
  transition:all .18s ease;font-family:inherit;
}
.seg button:hover{color:var(--text)}
.seg button.active{background:linear-gradient(135deg,rgba(56,189,248,.22),rgba(168,85,247,.22));color:#fff;box-shadow:0 0 0 1px rgba(56,189,248,.35) inset}
.datebar{
  display:flex;align-items:center;gap:10px;flex-wrap:wrap;
  padding:10px 14px;margin:-10px 0 18px;
  background:var(--card);border:1px solid var(--border);border-radius:var(--radius);
}
.datebar .dlabel{font-size:12px;color:var(--muted);font-weight:600;margin-right:2px}
.datebar .dpresets{display:flex;flex-wrap:wrap;gap:6px}
.datebar .dpresets button,.datebar .dreset{
  appearance:none;font-family:inherit;cursor:pointer;
  background:var(--card2);border:1px solid var(--border);color:var(--muted);
  padding:5px 11px;border-radius:999px;font-size:12px;font-weight:600;transition:all .16s;
}
.datebar .dpresets button:hover,.datebar .dreset:hover{color:var(--text);border-color:#2f4266}
.datebar .dpresets button.active{background:linear-gradient(135deg,rgba(56,189,248,.20),rgba(168,85,247,.20));color:#fff;border-color:rgba(56,189,248,.45)}
.datebar .dinputs{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.datebar input[type="date"]{
  background:var(--card2);border:1px solid var(--border);color:var(--text);
  padding:4px 9px;border-radius:8px;font-size:12px;font-family:inherit;color-scheme:dark;
}
.datebar input[type="date"]:focus{outline:none;border-color:var(--cyan)}
.datebar .dinfo{margin-left:auto;font-size:12px;color:var(--cyan);font-weight:600;font-variant-numeric:tabular-nums}
.credits-bar{
  margin:-12px 0 22px;
  background:linear-gradient(160deg,rgba(18,26,43,.92),rgba(15,22,38,.92));
  border:1px solid rgba(168,85,247,.28);border-radius:var(--radius);font-size:12.5px;
  overflow:hidden;transition:border-color .16s ease;
}
.credits-bar:hover{border-color:rgba(168,85,247,.52)}
.credits-head{
  width:100%;appearance:none;border:0;background:transparent;color:inherit;font-family:inherit;font-size:inherit;
  display:flex;align-items:center;gap:10px;flex-wrap:wrap;
  padding:10px 14px;cursor:pointer;text-align:left;
}
.credits-head:hover{background:rgba(168,85,247,.06)}
.credits-bar .cbadge{
  font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;
  padding:2px 9px;border-radius:999px;
  background:rgba(168,85,247,.14);color:var(--purple);border:1px solid rgba(168,85,247,.32);
}
.credits-bar .citems{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.credits-bar .cpill{
  display:inline-flex;align-items:center;gap:6px;
  padding:3px 10px;border-radius:999px;
  background:var(--card2);border:1px solid var(--border);color:var(--text);font-variant-numeric:tabular-nums;
}
.credits-bar .cpill b{color:var(--amber);font-weight:700}
.credits-bar .ctasks{margin-left:auto;color:var(--muted);font-size:12px;font-variant-numeric:tabular-nums}
.credits-bar .ctoggle{color:var(--purple);font-size:11.5px;font-weight:600;white-space:nowrap}
.credits-detail{
  border-top:1px solid color-mix(in srgb, var(--purple) 26%, transparent);padding:12px 14px 14px;
  background:color-mix(in srgb, var(--bg) 55%, transparent);display:grid;gap:12px;
}
.cdtool{
  background:var(--card2);border:1px solid var(--border);border-radius:10px;padding:12px 14px;
}
.cdtool-head{
  display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;
  margin-bottom:10px;font-weight:700;font-size:13px;
}
.cdtool-meta{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--muted);font-weight:500;font-variant-numeric:tabular-nums}
.cdmodels{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:8px}
.cdmodel{
  background:var(--card);border:1px solid var(--border);border-radius:8px;padding:8px 10px;
}
.cdmodel-top{display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12px}
.cdmodel-name{font-weight:600;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cdmodel-val{color:var(--amber);font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap}
.cdmodel-sub{display:flex;justify-content:space-between;font-size:11px;color:var(--muted);margin-top:4px;font-variant-numeric:tabular-nums}
.cdmodel-bar{height:3px;border-radius:999px;background:color-mix(in srgb, var(--border) 85%, transparent);overflow:hidden;margin-top:6px}
.cdmodel-fill{height:100%;border-radius:999px;background:linear-gradient(90deg,var(--amber),var(--purple))}
.cdnote{font-size:11.5px;color:var(--dim)}
.hero{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin-bottom:26px}
@media(max-width:960px){.hero{grid-template-columns:repeat(2,1fr)}}
@media(max-width:520px){.hero{grid-template-columns:1fr}}
.kpi{
  position:relative;overflow:hidden;
  background:linear-gradient(160deg,var(--card),var(--card2));
  border:1px solid var(--border);border-radius:var(--radius);
  padding:16px 16px 14px;
  box-shadow:var(--shadow);
}
.kpi::before{content:"";position:absolute;inset:0;border-radius:var(--radius);padding:1px;
  background:linear-gradient(135deg,color-mix(in srgb, var(--cyan) 38%, transparent),transparent 40%,transparent 60%,color-mix(in srgb, var(--purple) 34%, transparent));
  -webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);
  -webkit-mask-composite:xor;mask-composite:exclude;pointer-events:none}
.kpi .label{font-size:11.5px;color:var(--muted);text-transform:uppercase;letter-spacing:.6px;font-weight:600}
.kpi .value{font-size:26px;font-weight:800;margin-top:6px;letter-spacing:-.5px;font-variant-numeric:tabular-nums}
.kpi .sub{font-size:11.5px;color:var(--dim);margin-top:6px;font-variant-numeric:tabular-nums}
.kpi .accent{color:var(--cyan)}
.kpi.green .value{color:var(--green)}
.kpi.amber .value{color:var(--amber)}
.kpi.purple .value{color:var(--purple)}
.kpi.cyan .value{color:var(--cyan)}
.section{margin-bottom:30px}
.section h2{font-size:15px;font-weight:700;letter-spacing:.4px;margin:0 0 14px;display:flex;align-items:center;gap:10px}
.section h2 .bar{width:4px;height:16px;border-radius:2px;background:linear-gradient(180deg,var(--cyan),var(--purple))}
.section h2 .count{color:var(--dim);font-weight:500;font-size:12px}
.card{background:var(--card);border:1px solid var(--border);border-radius:var(--radius);padding:16px}
.vendors{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:14px}
.vendor{background:linear-gradient(160deg,var(--card),var(--card2));border:1px solid var(--border);border-radius:var(--radius);padding:14px}
.vendor .vname{font-weight:700;font-size:14px;display:flex;justify-content:space-between;align-items:center;gap:8px}
.vendor .vname .vtok{color:var(--cyan);font-size:12px;font-weight:600;font-variant-numeric:tabular-nums}
.vendor .vrow{display:flex;justify-content:space-between;font-size:12px;color:var(--muted);margin-top:8px;font-variant-numeric:tabular-nums}
.vendor .vrow b{color:var(--text);font-weight:600}
.vendor .vbar{height:4px;border-radius:999px;background:color-mix(in srgb, var(--border) 80%, transparent);overflow:hidden;margin-top:10px}
.vendor .vfill{height:100%;border-radius:999px;background:linear-gradient(90deg,var(--cyan),var(--purple))}
.tags{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}
.tag{font-size:10.5px;padding:2px 8px;border-radius:999px;background:color-mix(in srgb, var(--cyan) 12%, transparent);color:var(--cyan);border:1px solid color-mix(in srgb, var(--cyan) 30%, transparent);font-weight:600}
.tag.purple{background:color-mix(in srgb, var(--purple) 12%, transparent);color:var(--purple);border-color:color-mix(in srgb, var(--purple) 30%, transparent)}
.tag.green{background:color-mix(in srgb, var(--green) 12%, transparent);color:var(--green);border-color:color-mix(in srgb, var(--green) 30%, transparent)}
.tag.amber{background:color-mix(in srgb, var(--amber) 12%, transparent);color:var(--amber);border-color:color-mix(in srgb, var(--amber) 30%, transparent)}
.filters{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px}
.filters button{
  appearance:none;font-family:inherit;cursor:pointer;
  background:var(--card2);border:1px solid var(--border);color:var(--muted);
  padding:6px 13px;border-radius:999px;font-size:12px;font-weight:600;transition:all .16s;
}
.filters button:hover{color:var(--text);border-color:var(--cyan)}
.filters button.active{background:linear-gradient(135deg,color-mix(in srgb, var(--cyan) 22%, transparent),color-mix(in srgb, var(--purple) 22%, transparent));color:var(--text);border-color:var(--cyan)}
.tablewrap{overflow-x:auto;border:1px solid var(--border);border-radius:var(--radius);background:var(--card)}
table{width:100%;border-collapse:collapse;font-size:12.5px;min-width:900px}
thead th{
  position:sticky;top:0;background:var(--card2);color:var(--muted);
  text-align:left;font-weight:600;font-size:11px;text-transform:uppercase;letter-spacing:.5px;
  padding:11px 12px;border-bottom:1px solid var(--border);white-space:nowrap;cursor:pointer;user-select:none;
}
thead th:hover{color:var(--text)}
thead th .arrow{color:var(--cyan);margin-left:4px;font-size:10px}
tbody td{padding:10px 12px;border-bottom:1px solid color-mix(in srgb, var(--border) 60%, transparent);vertical-align:middle;font-variant-numeric:tabular-nums}
tbody tr:last-child td{border-bottom:0}
tbody tr:hover{background:color-mix(in srgb, var(--cyan) 6%, transparent)}
.num{text-align:right;font-variant-numeric:tabular-nums}
.pill{display:inline-block;font-size:10.5px;padding:2px 8px;border-radius:999px;font-weight:600;border:1px solid}
.pill.env{background:color-mix(in srgb, var(--cyan) 12%, transparent);color:var(--cyan);border-color:color-mix(in srgb, var(--cyan) 30%, transparent)}
.pill.env.wsl{background:color-mix(in srgb, var(--purple) 12%, transparent);color:var(--purple);border-color:color-mix(in srgb, var(--purple) 30%, transparent)}
.pill.prec{background:color-mix(in srgb, var(--green) 12%, transparent);color:var(--green);border-color:color-mix(in srgb, var(--green) 30%, transparent)}
.pill.prec.credits{background:color-mix(in srgb, var(--amber) 12%, transparent);color:var(--amber);border-color:color-mix(in srgb, var(--amber) 30%, transparent)}
.pill.prec.activity{background:color-mix(in srgb, var(--muted) 12%, transparent);color:var(--muted);border-color:color-mix(in srgb, var(--muted) 30%, transparent)}
.muted{color:var(--muted)}
.dim{color:var(--dim)}
.chart{display:flex;align-items:flex-end;gap:4px;height:200px;padding:14px 6px 0;border:1px solid var(--border);border-radius:var(--radius);background:var(--card);overflow-x:auto}
.bar-col{flex:1 1 0;min-width:8px;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;height:100%;position:relative;cursor:pointer}
.bar-col .bar{width:100%;max-width:34px;border-radius:4px 4px 0 0;background:linear-gradient(180deg,var(--cyan),color-mix(in srgb, var(--cyan) 35%, transparent));transition:filter .15s;min-height:2px}
.bar-col:hover .bar{filter:brightness(1.2)}
.bar-col .tip{
  position:absolute;bottom:calc(100% + 6px);left:50%;transform:translateX(-50%);
  background:var(--card);border:1px solid var(--border);border-radius:8px;padding:8px 10px;
  font-size:11px;white-space:nowrap;color:var(--text);pointer-events:none;opacity:0;transition:opacity .15s;
  box-shadow:var(--shadow);z-index:20;font-variant-numeric:tabular-nums;
}
.bar-col:hover .tip{opacity:1}
.bar-col .tip b{color:var(--cyan)}
.bar-col .tip .trow{display:flex;justify-content:space-between;gap:14px}
.chart-axis{display:flex;justify-content:space-between;font-size:10.5px;color:var(--dim);padding:6px 8px 0}
.coverage{margin:0 0 14px;padding:8px 12px;border:1px solid var(--border);border-left:3px solid var(--amber);border-radius:var(--radius);color:var(--muted);background:var(--card);font-size:12px}
.daily-note{margin-top:8px;color:var(--muted);font-size:12px}
.footer{margin-top:40px;padding-top:20px;border-top:1px solid var(--border);display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between;font-size:12px;color:var(--muted)}
.badge{display:inline-flex;align-items:center;gap:6px;padding:5px 11px;border-radius:999px;border:1px solid var(--border);background:var(--card2);font-weight:600;font-size:11.5px}
.badge .dot{width:7px;height:7px;border-radius:50%}
.badge.license .dot{background:var(--green);box-shadow:0 0 8px var(--green)}
.badge.license.inactive .dot{background:var(--amber);box-shadow:0 0 8px var(--amber)}
.badge.pii .dot{background:var(--cyan);box-shadow:0 0 8px var(--cyan)}
.badge.price .dot{background:var(--purple);box-shadow:0 0 8px var(--purple)}
.fx-pill{font-size:11.5px;color:var(--muted);padding:4px 10px;border-radius:999px;background:var(--card2);border:1px solid var(--border);font-variant-numeric:tabular-nums}
.empty{padding:24px;text-align:center;color:var(--dim);font-size:12.5px}
a{color:var(--cyan);text-decoration:none}
a:hover{text-decoration:underline}
.hidden{display:none !important}
</style>
</head>
<body>
<div class="wrap">
  <div class="topbar">
    <div class="brand"><span class="dot"></span>Token Radar <small>FinOps</small></div>
    <div class="spacer"></div>
    <div class="seg" id="langSeg">
      <button data-lang="zh" class="active">中文</button>
      <button data-lang="en">English</button>
    </div>
    <span class="fx-pill" id="fxInfo"></span>
    <div class="seg" id="curSeg">
      <button data-cur="usd" class="active">$ USD</button>
      <button data-cur="cny">¥ RMB</button>
    </div>
  </div>

  <div class="datebar" id="datebar">
    <span class="dlabel" data-i18n="dateRangeLbl">Date Range</span>
    <div class="dpresets" id="datePresets">
      <button type="button" data-preset="all" class="active" data-i18n="pAll">All Time</button>
      <button type="button" data-preset="today" data-i18n="pToday">Today</button>
      <button type="button" data-preset="7d" data-i18n="p7d">Last 7d</button>
      <button type="button" data-preset="30d" data-i18n="p30d">Last 30d</button>
      <button type="button" data-preset="month" data-i18n="pMonth">This Month</button>
    </div>
    <div class="dinputs">
      <input type="date" id="dateFrom" aria-label="From date" />
      <span class="dim">~</span>
      <input type="date" id="dateTo" aria-label="To date" />
      <button type="button" class="dreset" id="dateReset" data-i18n="reset">Reset</button>
    </div>
    <span class="dinfo" id="dateRangeInfo"></span>
  </div>

  <div class="coverage" id="coverage" role="status" hidden></div>
  <div class="hero" id="hero"></div>
  <div class="credits-bar" id="creditsBanner" hidden></div>

  <div class="section">
    <h2><span class="bar"></span><span data-i18n="secVendors">Vendor Breakdown</span> <span class="count" id="vendorCount"></span></h2>
    <div class="vendors" id="vendors"></div>
  </div>

  <div class="section">
    <h2><span class="bar"></span><span data-i18n="secTools">Tool Leaderboard</span> <span class="count" id="toolCount"></span></h2>
    <div class="filters" id="toolFilters">
      <button data-filter="all" class="active" data-i18n="fAll">All</button>
      <button data-filter="exact_tokens" data-i18n="fTokens">Exact Tokens</button>
      <button data-filter="exact_credits" data-i18n="fCredits">Exact Credits</button>
      <button data-filter="activity" data-i18n="fActivity">Activity</button>
      <button data-filter="wsl" data-i18n="fWsl">WSL</button>
    </div>
    <div class="tablewrap">
      <table id="toolTable">
        <thead><tr id="toolHead"></tr></thead>
        <tbody id="toolBody"></tbody>
      </table>
    </div>
  </div>

  <div class="section">
    <h2><span class="bar"></span><span data-i18n="secModels">Top Models Cross-Tool</span> <span class="count" id="modelCount"></span></h2>
    <div class="tablewrap">
      <table id="modelTable">
        <thead><tr id="modelHead"></tr></thead>
        <tbody id="modelBody"></tbody>
      </table>
    </div>
  </div>

  <div class="section">
    <h2><span class="bar"></span><span data-i18n="secDaily">Daily Activity</span> <span class="count" id="dailyCount"></span></h2>
    <div class="chart" id="chart"></div>
    <div class="chart-axis" id="chartAxis"></div>
    <div class="daily-note" id="dailyCoverage" hidden></div>
  </div>

  <div class="footer" id="footer"></div>
</div>

<button id="themeFab" class="theme-fab" type="button" aria-expanded="false">🎨 <span data-i18n="themeBtn">皮肤 / Themes</span></button>
<div id="themeDrawer" class="theme-drawer" role="dialog" aria-label="Theme Packs" hidden>
  <div class="td-head"><span data-i18n="themeTitle">主题与可安装皮肤包</span><button type="button" class="td-close" id="themeClose" aria-label="Close">✕</button></div>
  <div class="td-list" id="themeList"></div>
  <div class="td-actions">
    <button type="button" id="themeImportBtn" data-i18n="themeImport">+ 安装皮肤包 (.json)</button>
    <button type="button" id="themeExportBtn" data-i18n="themeExport">⬇ 导出模板</button>
    <input type="file" id="themeImportInput" accept=".json,application/json" hidden />
  </div>
  <div class="td-msg" id="themeMsg"></div>
</div>

<script id="radar-data" type="application/json">${data}</script>
<script id="radar-themes" type="application/json">${safePacks}</script>
<script>
(function(){
  "use strict";
  var REPORT = {};
  try { REPORT = JSON.parse(document.getElementById("radar-data").textContent || "{}"); } catch(e){ REPORT = {}; }

  var initialRange = REPORT.dateRange || null;
  var state = {
    lang: "zh", currency: "usd", toolFilter: "all", toolSort: { key: "totalTokens", dir: "desc" },
    datePreset: initialRange ? "custom" : "all",
    dateFrom: (initialRange && initialRange.from) || null,
    dateTo: (initialRange && initialRange.to) || null,
    creditsExpanded: false
  };

  var I18N = {
    zh: {
      secVendors:"供应商明细", secTools:"工具排行榜", secModels:"跨工具模型排行", secDaily:"每日活跃度",
      dateRangeLbl:"统计日期", pAll:"全部", pToday:"今日", p7d:"近 7 天", p30d:"近 30 天", pMonth:"本月", reset:"重置",
      fAll:"全部", fTokens:"精确 Token", fCredits:"精确积分", fActivity:"仅活跃度", fWsl:"WSL",
      kpiTokens:"总 Token 数", kpiValue:"已知费用与估值", kpiCache:"Prompt 缓存节省", kpiDaily:"日均消耗与活跃",
      aigcBadge:"AIGC 积分", creditsShow:"▾ 展开明细", creditsHide:"▴ 收起明细",
      creditsNote:"说明：积分取自本地工具日志（logged credits），不含未核验退回/结算规则。",
      uncached:"未缓存", cacheRead:"缓存读取", output:"输出",
      cacheHit:"缓存命中率", tasks:"个 AIGC 任务", envs:"环境", duration:"耗时",
      perDay:"/天", daysUnit:"天", activeDays:"活跃天", toolsUnit:"工具", callsUnit:"调用", aigcUnit:"AIGC 任务",
      vendor:"供应商", tools:"工具", calls:"调用", tasksLbl:"任务", tokens:"Token", credits:"积分", value:"价值",
      toolName:"工具", env:"环境", category:"类别", precision:"精度", sessions:"会话", callsTasks:"调用/任务", notes:"备注",
      model:"模型", vendorLbl:"供应商", uncachedIn:"未缓存输入", cacheReadLbl:"缓存读取", cacheWriteLbl:"缓存写入", unsplitLbl:"未拆分", outputLbl:"输出",
      exactTokens:"精确 Token", exactCredits:"精确积分", activityOnly:"仅活跃度",
      license:"许可证", priceCatalog:"价格目录", models:"个模型", ratesDate:"费率日期",
      zeroPii:"零 PII · 仅本地", generated:"生成于", noData:"暂无数据",
      day:"日期", callsShort:"调用", tasksShort:"任务", creditsShort:"积分",
      undatedAll:"部分用量缺少事件日期，仅纳入总计。",
      undatedFiltered:"当前按日期过滤；缺少事件日期的记录未计入。",
      themeBtn:"皮肤", themeTitle:"主题与可安装皮肤包", themeImport:"+ 安装皮肤包 (.json)", themeExport:"⬇ 导出模板"
    },
    en: {
      secVendors:"Vendor Breakdown", secTools:"Tool Leaderboard", secModels:"Top Models Cross-Tool", secDaily:"Daily Activity",
      dateRangeLbl:"Date Range", pAll:"All Time", pToday:"Today", p7d:"Last 7d", p30d:"Last 30d", pMonth:"This Month", reset:"Reset",
      fAll:"All", fTokens:"Exact Tokens", fCredits:"Exact Credits", fActivity:"Activity", fWsl:"WSL",
      kpiTokens:"Total Tokens", kpiValue:"Known Costs & Estimates", kpiCache:"Prompt Cache Savings", kpiDaily:"Daily Avg & Activity",
      aigcBadge:"AIGC Credits", creditsShow:"▾ Breakdown", creditsHide:"▴ Hide",
      creditsNote:"Note: Figures reflect locally logged credits (refund/settlement rules unverified).",
      uncached:"Uncached", cacheRead:"Cache Read", output:"Output",
      cacheHit:"Cache Hit Ratio", tasks:"AIGC tasks", envs:"Environments", duration:"Duration",
      perDay:"/d", daysUnit:"days", activeDays:"active days", toolsUnit:"tools", callsUnit:"calls", aigcUnit:"AIGC tasks",
      vendor:"Vendor", tools:"Tools", calls:"Calls", tasksLbl:"Tasks", tokens:"Tokens", credits:"Credits", value:"Value",
      toolName:"Tool", env:"Env", category:"Category", precision:"Precision", sessions:"Sessions", callsTasks:"Calls/Tasks", notes:"Notes",
      model:"Model", vendorLbl:"Vendor", uncachedIn:"Uncached In", cacheReadLbl:"Cache Read", cacheWriteLbl:"Cache Write", unsplitLbl:"Unsplit", outputLbl:"Output",
      exactTokens:"Exact Tokens", exactCredits:"Exact Credits", activityOnly:"Activity Only",
      license:"License", priceCatalog:"Price Catalog", models:"models", ratesDate:"Rates date",
      zeroPii:"Zero-PII · Local Only", generated:"Generated", noData:"No data",
      day:"Day", callsShort:"Calls", tasksShort:"Tasks", creditsShort:"Credits",
      undatedAll:"Usage without event dates appears in totals only.",
      undatedFiltered:"Filtered by date; records without event dates are excluded.",
      themeBtn:"Themes", themeTitle:"Themes & Installable Packs", themeImport:"+ Install Pack (.json)", themeExport:"⬇ Export Template"
    }
  };
  function t(k){ return (I18N[state.lang] && I18N[state.lang][k]) || k; }

  function esc(s){
    if (s === null || s === undefined) return "";
    return String(s).replace(/[&<>"']/g, function(c){
      return c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === '"' ? "&quot;" : "&#39;";
    });
  }
  function num(n){
    if (n === null || n === undefined || isNaN(n)) return "0";
    var v = Number(n);
    if (Math.abs(v) >= 1e9) return (v/1e9).toFixed(2) + "B";
    if (Math.abs(v) >= 1e6) return (v/1e6).toFixed(2) + "M";
    if (Math.abs(v) >= 1e3) return (v/1e3).toFixed(1) + "K";
    return String(Math.round(v));
  }
  function numFull(n){
    if (n === null || n === undefined || isNaN(n)) return "0";
    return Number(n).toLocaleString("en-US");
  }
  function money(usd, cny){
    if (usd === null) return "—";
    if (state.currency === "cny") {
      var c = (cny !== undefined && cny !== null) ? cny : (usd || 0) * (REPORT.pricingCatalog && REPORT.pricingCatalog.usdToCny || 6.6774);
      return "¥" + Number(c).toFixed(2);
    }
    return "$" + Number(usd || 0).toFixed(2);
  }
  function pct(n){ return (Number(n||0)).toFixed(1) + "%"; }
  function creditText(row){
    var parts = row.creditTotals || row.creditsByTool;
    if (parts && parts.length) return parts.map(function(c){ return (c.toolName||c.toolId||"")+": "+numFull(c.creditsUsed)+" "+(c.creditUnitLabel||"")+(c.unknownCreditCount>0?" + ?":""); }).join(" · ");
    var n = row.totalCreditsUsed !== undefined ? row.totalCreditsUsed : row.creditsUsed;
    var unk = (row.unknownCreditCount || 0) > 0;
    if ((n === null || n === undefined || Number(n) === 0) && !unk) return "—";
    return (n === null ? "—" : numFull(n||0))+(unk?" + ?":"");
  }
  function shortToolLabel(c){
    return String(c.toolName||c.toolId||"").replace(/\s*\([^)]*\)\s*/g, " ").trim();
  }
  function coverageText(row){
    if (row.costCoverage === "partial") return state.lang === "zh" ? " · 部分用量未计价" : " · Partly unpriced";
    if (row.costCoverage === "none") return state.lang === "zh" ? " · 费用未知" : " · Cost unknown";
    return "";
  }
  function addDaysIso(dayIso, deltaDays){
    var parts = String(dayIso).split("-");
    var d = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]) + deltaDays));
    return d.toISOString().slice(0, 10);
  }
  function anchorDayIso(){
    var g = REPORT.generatedAt;
    if (typeof g === "string" && /^\d{4}-\d{2}-\d{2}/.test(g)) return g.slice(0, 10);
    return new Date().toISOString().slice(0, 10);
  }
  function presetBounds(preset){
    var anchor = anchorDayIso();
    if (preset === "today") return { from: anchor, to: anchor };
    if (preset === "7d") return { from: addDaysIso(anchor, -6), to: anchor };
    if (preset === "30d") return { from: addDaysIso(anchor, -29), to: anchor };
    if (preset === "month") return { from: anchor.slice(0, 8) + "01", to: anchor };
    return { from: null, to: null };
  }
  function roundNum(v, digits){
    var m = Math.pow(10, digits);
    return Math.round(v * m) / m;
  }
  function isCreditPrecision(p){
    return p === "logged_credits" || p === "exact_credits";
  }
  function mergeCreditEntry(map, row){
    if (!isCreditPrecision(row.precision)) return;
    if (!(row.creditsUsed || row.unknownCreditCount || row.tasksCount || (row.creditsByTool && row.creditsByTool.length))) return;
    var parts = row.creditsByTool && row.creditsByTool.length ? row.creditsByTool : [{
      toolId: row.toolId, toolName: row.toolName, creditUnitLabel: row.creditUnitLabel || "",
      creditsUsed: row.creditsUsed || 0, unpricedCredits: row.unpricedCredits || 0,
      pricedCredits: row.pricedCredits || 0, unknownCreditCount: row.unknownCreditCount || 0
    }];
    parts.forEach(function(p){
      if (!p.toolId) return;
      var cur = map[p.toolId];
      if (!cur) {
        cur = {
          toolId: p.toolId, toolName: p.toolName || row.toolName || p.toolId,
          creditUnitLabel: p.creditUnitLabel || row.creditUnitLabel || "",
          creditsUsed: 0, unpricedCredits: 0, pricedCredits: 0, unknownCreditCount: 0
        };
        map[p.toolId] = cur;
      }
      cur.creditsUsed += Number(p.creditsUsed) || 0;
      cur.unpricedCredits += Number(p.unpricedCredits) || 0;
      cur.pricedCredits += Number(p.pricedCredits) || 0;
      cur.unknownCreditCount += Number(p.unknownCreditCount) || 0;
    });
  }
  function finalizeCreditMap(map){
    var list = Object.keys(map).map(function(k){ return map[k]; });
    var unpriced = list.filter(function(c){ return c.unpricedCredits > 0 || c.unknownCreditCount > 0; });
    return { creditsByTool: list, unpricedCreditsByTool: unpriced, totalCreditsUsed: list.length <= 1 ? (list[0] ? list[0].creditsUsed : 0) : null };
  }
  function computeCoverage(item, creditsByTool){
    var pricedCredits = creditsByTool.reduce(function(s, c){ return s + (c.pricedCredits || 0); }, 0);
    var hasUnpricedCredits = creditsByTool.some(function(c){ return (c.unpricedCredits || 0) > 0 || (c.unknownCreditCount || 0) > 0; });
    var incomplete = (item.unpricedTokens || 0) > 0 || (item.unpricedActivityCount || 0) > 0 || hasUnpricedCredits;
    if (!incomplete) return "full";
    return (item.pricedTokens || 0) > 0 || (item.directCostCount || 0) > 0 || pricedCredits > 0 ? "partial" : "none";
  }
  function newBucket(extra){
    var obj = {
      sessionsCount:0, callsCount:0, tasksCount:0,
      uncachedInputTokens:0, cacheReadTokens:0, cacheWriteTokens:0, outputTokens:0, unsplitTokens:0, reasoningTokens:0, totalTokens:0,
      creditsUsed:0, unpricedCredits:0, pricedCredits:0, unknownCreditCount:0,
      recordedUsd:0, estimatedUsd:0, actualUsd:0, actualCny:0, cacheSavedUsd:0, cacheSavedCny:0, uncachedBaselineUsd:0,
      unpricedTokens:0, pricedTokens:0, unpricedActivityCount:0, directCostCount:0,
      _credits: {}, _tools: {}
    };
    if (extra) Object.keys(extra).forEach(function(k){ obj[k] = extra[k]; });
    return obj;
  }
  function addRowToBucket(b, row, usdToCny){
    var fields = ["sessionsCount","callsCount","tasksCount","uncachedInputTokens","cacheReadTokens","cacheWriteTokens","outputTokens","unsplitTokens","reasoningTokens","totalTokens","creditsUsed","unpricedCredits","pricedCredits","unknownCreditCount","recordedUsd","estimatedUsd","cacheSavedUsd","uncachedBaselineUsd","unpricedTokens","pricedTokens","unpricedActivityCount","directCostCount"];
    fields.forEach(function(f){ b[f] += Number(row[f]) || 0; });
    if (row.toolName) b._tools[row.toolName] = true;
    mergeCreditEntry(b._credits, row);
    b.actualUsd = roundNum(b.recordedUsd + b.estimatedUsd, 4);
    b.actualCny = roundNum((b.recordedUsd + b.estimatedUsd) * usdToCny, 2);
    b.cacheSavedCny = roundNum(b.cacheSavedUsd * usdToCny, 2);
  }
  function finalizeBucket(b){
    var cb = finalizeCreditMap(b._credits);
    var out = Object.assign({}, b);
    delete out._credits; delete out._tools;
    out.tools = Object.keys(b._tools);
    out.creditsByTool = cb.creditsByTool;
    out.unpricedCreditsByTool = cb.unpricedCreditsByTool;
    out.costCoverage = computeCoverage(out, cb.creditsByTool);
    return out;
  }
  var _cachedKey = null, _cachedView = null;
  function getActiveView(){
    var from = state.dateFrom || null, to = state.dateTo || null;
    var key = String(from || "") + "|" + String(to || "") + "|" + String(REPORT.generatedAt || "");
    if (_cachedKey === key && _cachedView) return _cachedView;
    var repRange = REPORT.dateRange || null;
    var matchesReportRange = repRange && from === (repRange.from || null) && to === (repRange.to || null);
    if ((!from && !to) || matchesReportRange) {
      _cachedKey = key;
      _cachedView = {
        summary: REPORT.summary || {}, tools: REPORT.tools || [], vendors: REPORT.vendors || [],
        models: REPORT.models || [], dailySeries: REPORT.dailySeries || [], filtered: Boolean(from || to)
      };
      return _cachedView;
    }
    var usdToCny = (REPORT.pricingCatalog && REPORT.pricingCatalog.usdToCny) || 6.6774;
    var inRange = function(day){ return day && (!from || day >= from) && (!to || day <= to); };
    var notesByTool = {};
    (REPORT.tools || []).forEach(function(tl){ notesByTool[(tl.toolId || "") + "|" + (tl.envId || "")] = tl.notes || ""; });
    var toolMap = {}, vendorMap = {}, modelMap = {}, sumBucket = newBucket();
    (REPORT.dailyBreakdown || []).forEach(function(row){
      if (!inRange(row.day)) return;
      if (from && to && from > to) return;
      var tKey = (row.toolId || "") + "|" + (row.envId || "");
      if (!toolMap[tKey]) {
        toolMap[tKey] = newBucket({
          toolId: row.toolId, toolName: row.toolName, envId: row.envId,
          category: row.category, precision: row.precision, creditUnitLabel: row.creditUnitLabel || "",
          notes: notesByTool[tKey] || "", _models: {}
        });
      }
      var tmKey = row.matchedId || row.rawModel || "unknown";
      if (!toolMap[tKey]._models[tmKey]) {
        toolMap[tKey]._models[tmKey] = {
          rawModel: tmKey, matchedLabel: row.matchedLabel || tmKey,
          tasksCount:0, callsCount:0, totalTokens:0, creditsUsed:0, unknownCreditCount:0, actualUsd:0, actualCny:0
        };
      }
      var tmEntry = toolMap[tKey]._models[tmKey];
      tmEntry.tasksCount += Number(row.tasksCount) || 0;
      tmEntry.callsCount += Number(row.callsCount) || 0;
      tmEntry.totalTokens += Number(row.totalTokens) || 0;
      tmEntry.creditsUsed += Number(row.creditsUsed) || 0;
      tmEntry.unknownCreditCount += Number(row.unknownCreditCount) || 0;
      tmEntry.actualUsd = roundNum(tmEntry.actualUsd + (Number(row.actualUsd) || 0), 4);
      tmEntry.actualCny = roundNum(tmEntry.actualUsd * usdToCny, 2);

      var vKey = row.vendor || "Other / Router";
      if (!vendorMap[vKey]) vendorMap[vKey] = newBucket({ vendor: vKey });
      var mId = row.matchedId || row.rawModel || "unknown";
      var mKey = vKey + "|" + mId;
      if (!modelMap[mKey]) modelMap[mKey] = newBucket({ rawModel: mId, matchedId: mId, matchedLabel: row.matchedLabel || mId, vendor: vKey });
      addRowToBucket(toolMap[tKey], row, usdToCny);
      addRowToBucket(vendorMap[vKey], row, usdToCny);
      addRowToBucket(modelMap[mKey], row, usdToCny);
      addRowToBucket(sumBucket, row, usdToCny);
    });
    var tools = Object.keys(toolMap).map(function(k){
      var modelMapObj = toolMap[k]._models || {};
      delete toolMap[k]._models;
      var out = finalizeBucket(toolMap[k]);
      out.models = Object.keys(modelMapObj).map(function(mk){ return modelMapObj[mk]; })
        .sort(function(a,b){ return (b.creditsUsed - a.creditsUsed) || (b.actualUsd - a.actualUsd) || (b.totalTokens - a.totalTokens); });
      return out;
    }).sort(function(a,b){ return (b.totalTokens - a.totalTokens) || (b.tasksCount - a.tasksCount) || (b.callsCount - a.callsCount); });
    var vendors = Object.keys(vendorMap).map(function(k){ return finalizeBucket(vendorMap[k]); })
      .sort(function(a,b){ return (b.actualUsd - a.actualUsd) || (b.totalTokens - a.totalTokens); });
    var models = Object.keys(modelMap).map(function(k){ return finalizeBucket(modelMap[k]); })
      .sort(function(a,b){ return (b.totalTokens - a.totalTokens) || (b.actualUsd - a.actualUsd); });
    var sumFin = finalizeBucket(sumBucket);
    var sumCredits = finalizeCreditMap(sumBucket._credits);
    var inputTok = sumFin.uncachedInputTokens + sumFin.cacheReadTokens + sumFin.cacheWriteTokens;
    var detectedIds = {};
    tools.forEach(function(tl){ if (tl.toolId) detectedIds[tl.toolId] = true; });
    var summary = Object.assign({}, REPORT.summary || {}, sumFin, {
      detectedToolCount: Object.keys(detectedIds).length,
      toolEnvironmentCount: tools.length,
      totalSessions: sumFin.sessionsCount,
      totalCalls: tools.filter(function(tl){ return tl.precision !== "activity_only"; }).reduce(function(s,tl){ return s + (tl.callsCount || 0); }, 0),
      totalTasks: tools.filter(function(tl){ return isCreditPrecision(tl.precision); }).reduce(function(s,tl){ return s + (tl.tasksCount || 0); }, 0),
      activityRecords: tools.filter(function(tl){ return tl.precision === "activity_only"; }).reduce(function(s,tl){ return s + (tl.unpricedActivityCount || 0); }, 0),
      totalCreditsUsed: sumCredits.totalCreditsUsed,
      creditsByTool: sumCredits.creditsByTool,
      unpricedCreditsByTool: sumCredits.unpricedCreditsByTool,
      totalActualUsd: roundNum(sumFin.recordedUsd + sumFin.estimatedUsd, 2),
      totalActualCny: roundNum((sumFin.recordedUsd + sumFin.estimatedUsd) * usdToCny, 2),
      totalRecordedUsd: roundNum(sumFin.recordedUsd, 2),
      totalEstimatedUsd: roundNum(sumFin.estimatedUsd, 2),
      totalCacheSavedUsd: roundNum(sumFin.cacheSavedUsd, 2),
      totalCacheSavedCny: roundNum(sumFin.cacheSavedUsd * usdToCny, 2),
      cacheHitRatioPct: inputTok > 0 ? roundNum((sumFin.cacheReadTokens / inputTok) * 100, 1) : 0
    });
    var dailySeries = (REPORT.dailySeries || []).filter(function(d){
      if (from && to && from > to) return false;
      return inRange(d.day);
    });
    _cachedKey = key;
    _cachedView = { summary: summary, tools: tools, vendors: vendors, models: models, dailySeries: dailySeries, filtered: true };
    return _cachedView;
  }

  function el(tag, cls, text){
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }

  function renderDateBar(){
    var info = document.getElementById("dateRangeInfo");
    var fromEl = document.getElementById("dateFrom");
    var toEl = document.getElementById("dateTo");
    if (fromEl && fromEl.value !== (state.dateFrom || "")) fromEl.value = state.dateFrom || "";
    if (toEl && toEl.value !== (state.dateTo || "")) toEl.value = state.dateTo || "";
    document.querySelectorAll("#datePresets button").forEach(function(b){
      b.classList.toggle("active", b.getAttribute("data-preset") === state.datePreset);
    });
    if (info) {
      if (state.dateFrom && state.dateTo && state.dateFrom > state.dateTo) {
        info.textContent = state.lang === "zh" ? "起始日期晚于结束日期" : "From > To";
      } else if (state.dateFrom || state.dateTo) {
        info.textContent = (state.dateFrom || "...") + " ~ " + (state.dateTo || "...");
      } else {
        info.textContent = t("pAll");
      }
    }
  }

  function renderCoverage(){
    var host = document.getElementById("coverage");
    var summary = REPORT.summary || {};
    var warnings = REPORT.warnings || [];
    host.hidden = !summary.sourceCoverageIncomplete;
    var label = state.lang === "zh" ? "部分来源的用量不完整。" : "Usage is incomplete for some sources.";
    var details = warnings.slice(0,8).map(function(w){
      return w.scope+" / "+w.kind+(w.envId?" ("+w.envId+")":"")+(w.count?" ×"+w.count:"");
    });
    host.textContent = details.length ? label+" "+details.join(" · ") : label;
  }

  function renderHero(view){
    var s = view.summary || {};
    var host = document.getElementById("hero");
    host.innerHTML = "";
    var activeDays = (view.dailySeries || []).length;
    var dailyAvgVal = activeDays > 0 && s.costCoverage !== "none"
      ? money((s.totalActualUsd || 0) / activeDays, (s.totalActualCny || 0) / activeDays) + t("perDay")
      : numFull(activeDays) + " " + t("daysUnit");
    var dailySub = numFull(activeDays) + " " + t("activeDays") + " · "
      + numFull(s.detectedToolCount || 0) + " " + t("toolsUnit") + " · "
      + numFull(s.totalCalls || 0) + " " + t("callsUnit")
      + (s.totalTasks > 0 ? " · " + numFull(s.totalTasks) + " " + t("aigcUnit") : "")
      + ((s.environmentsScanned || []).length ? " · " + s.environmentsScanned.join(", ") : "");
    var cards = [
      { cls:"cyan", label:t("kpiTokens"), value:num(s.totalTokens||0),
        sub: t("uncached")+" "+num(s.uncachedInputTokens||0)+" · "+t("cacheRead")+" "+num(s.cacheReadTokens||0)+" · "+t("cacheWriteLbl")+" "+num(s.cacheWriteTokens||0)+" · "+t("output")+" "+num(s.outputTokens||0)+" · "+t("unsplitLbl")+" "+num(s.unsplitTokens||0) },
      { cls:"green", label:t("kpiValue"), value:money(s.costCoverage === "none" ? null : s.totalActualUsd, s.totalActualCny),
        sub: (state.lang === "zh" ? "记录 " : "Recorded ")+money(s.totalRecordedUsd)+" · "+
          (state.lang === "zh" ? "估值 " : "Estimated ")+money(s.totalEstimatedUsd)+coverageText(s) },
      { cls:"amber", label:t("kpiCache"), value:money(s.totalCacheSavedUsd||0, s.totalCacheSavedCny||0),
        sub: t("cacheHit")+" "+pct(s.cacheHitRatioPct||0) },
      { cls:"purple", label:t("kpiDaily"), value:dailyAvgVal, sub: dailySub }
    ];
    cards.forEach(function(c){
      var k = el("div","kpi "+c.cls);
      k.appendChild(el("div","label",c.label));
      k.appendChild(el("div","value",c.value));
      k.appendChild(el("div","sub",c.sub));
      host.appendChild(k);
    });
  }

  function renderCreditsBanner(view){
    var banner = document.getElementById("creditsBanner");
    var s = view.summary || {};
    var parts = s.creditsByTool || [];
    banner.innerHTML = "";
    if (!parts.length) { banner.hidden = true; return; }
    banner.hidden = false;

    var head = el("button","credits-head");
    head.type = "button";
    head.setAttribute("aria-expanded", state.creditsExpanded ? "true" : "false");
    head.appendChild(el("span","cbadge",t("aigcBadge")));
    var items = el("div","citems");
    parts.forEach(function(c){
      var pill = el("span","cpill");
      pill.appendChild(el("span",null,shortToolLabel(c)+":"));
      pill.appendChild(el("b",null,numFull(c.creditsUsed||0)+(c.unknownCreditCount>0?" + ?":"")));
      items.appendChild(pill);
    });
    head.appendChild(items);
    head.appendChild(el("span","ctasks",numFull(s.totalTasks||0)+" "+t("tasks")));
    head.appendChild(el("span","ctoggle", state.creditsExpanded ? t("creditsHide") : t("creditsShow")));
    head.addEventListener("click", function(){
      state.creditsExpanded = !state.creditsExpanded;
      renderCreditsBanner(getActiveView());
    });
    banner.appendChild(head);

    if (!state.creditsExpanded) return;

    var detail = el("div","credits-detail");
    detail.id = "creditsDetail";
    var creditTools = (view.tools || []).filter(function(tl){
      return isCreditPrecision(tl.precision) && ((tl.creditsUsed||0) > 0 || (tl.tasksCount||0) > 0 || (tl.unknownCreditCount||0) > 0);
    });
    creditTools.forEach(function(tl){
      var card = el("div","cdtool");
      var top = el("div","cdtool-head");
      var left = el("div");
      left.style.display = "flex";
      left.style.alignItems = "center";
      left.style.gap = "8px";
      left.appendChild(el("span",null,tl.toolName || tl.toolId || "—"));
      left.appendChild(el("span","pill env"+(String(tl.envId||"").indexOf("wsl")===0?" wsl":""), tl.envId || "host"));
      top.appendChild(left);
      var metaText = numFull(tl.creditsUsed||0) + (tl.creditUnitLabel ? " " + tl.creditUnitLabel : "")
        + ((tl.unknownCreditCount||0) > 0 ? " + " + tl.unknownCreditCount + " ?" : "")
        + " · " + numFull(tl.tasksCount||0) + " " + t("tasks");
      top.appendChild(el("span","cdtool-meta",metaText));
      card.appendChild(top);

      var models = (tl.models || []).slice().sort(function(a,b){
        return ((b.creditsUsed||0) - (a.creditsUsed||0)) || ((b.tasksCount||0) - (a.tasksCount||0));
      });
      if (models.length) {
        var grid = el("div","cdmodels");
        var totalToolCredits = tl.creditsUsed || models.reduce(function(acc,m){ return acc + (Number(m.creditsUsed)||0); }, 0);
        models.forEach(function(m){
          var mc = el("div","cdmodel");
          var mtop = el("div","cdmodel-top");
          mtop.appendChild(el("span","cdmodel-name",m.matchedLabel || m.rawModel || "unknown"));
          var valStr = numFull(m.creditsUsed||0) + ((m.unknownCreditCount||0) > 0 ? " + ?" : "");
          mtop.appendChild(el("span","cdmodel-val",valStr));
          mc.appendChild(mtop);
          var sharePct = totalToolCredits > 0 ? ((Number(m.creditsUsed)||0) / totalToolCredits) * 100 : 0;
          var msub = el("div","cdmodel-sub");
          msub.appendChild(el("span",null,numFull(m.tasksCount||0)+" "+t("tasksLbl")));
          msub.appendChild(el("span",null,pct(sharePct)));
          mc.appendChild(msub);
          var bar = el("div","cdmodel-bar");
          var fill = el("div","cdmodel-fill");
          fill.style.width = Math.max(sharePct > 0 ? 3 : 0, Math.min(100, Math.round(sharePct))) + "%";
          bar.appendChild(fill);
          mc.appendChild(bar);
          grid.appendChild(mc);
        });
        card.appendChild(grid);
      }
      detail.appendChild(card);
    });
    detail.appendChild(el("div","cdnote",t("creditsNote")));
    banner.appendChild(detail);
  }

  function renderVendors(view){
    var host = document.getElementById("vendors");
    host.innerHTML = "";
    var vendors = view.vendors || [];
    document.getElementById("vendorCount").textContent = "("+vendors.length+")";
    if (!vendors.length){ host.appendChild(el("div","empty",t("noData"))); return; }
    var totalUsdSum = vendors.reduce(function(s,x){ return s + (Number(x.actualUsd)||0); }, 0);
    var totalTokSum = vendors.reduce(function(s,x){ return s + (Number(x.totalTokens)||0); }, 0);
    vendors.forEach(function(v){
      var card = el("div","vendor");
      var sharePct = totalUsdSum > 0
        ? ((Number(v.actualUsd)||0) / totalUsdSum) * 100
        : (totalTokSum > 0 ? ((Number(v.totalTokens)||0) / totalTokSum) * 100 : 0);
      var name = el("div","vname");
      name.appendChild(el("span",null,v.vendor||"—"));
      name.appendChild(el("span","vtok",num(v.totalTokens||0)+" tok · "+pct(sharePct)));
      card.appendChild(name);
      var bar = el("div","vbar");
      var fill = el("div","vfill");
      fill.style.width = Math.max(sharePct > 0 ? 3 : 0, Math.min(100, Math.round(sharePct))) + "%";
      bar.appendChild(fill);
      card.appendChild(bar);
      var r1 = el("div","vrow");
      r1.appendChild(el("span",null,t("value")));
      r1.appendChild(el("b",null,money(v.costCoverage === "none" ? null : v.actualUsd, v.actualCny)+coverageText(v)));
      card.appendChild(r1);
      if ((v.creditsByTool && v.creditsByTool.length > 0) || (v.creditsUsed || 0) > 0 || (v.unknownCreditCount || 0) > 0) {
        var r2 = el("div","vrow");
        r2.appendChild(el("span",null,t("credits")));
        r2.appendChild(el("b",null,creditText(v)));
        card.appendChild(r2);
      }
      var r3 = el("div","vrow");
      r3.appendChild(el("span",null,t("calls")+" / "+t("tasksLbl")));
      r3.appendChild(el("b",null,numFull(v.callsCount||0)+" / "+numFull(v.tasksCount||0)));
      card.appendChild(r3);
      if (v.tools && v.tools.length){
        var tags = el("div","tags");
        v.tools.slice(0,8).forEach(function(tn){ tags.appendChild(el("span","tag",tn)); });
        card.appendChild(tags);
      }
      host.appendChild(card);
    });
  }

  function precisionLabel(p){
    if (p === "exact_tokens") return t("exactTokens");
    if (p === "exact_credits" || p === "logged_credits") return t("exactCredits");
    return t("activityOnly");
  }
  function precisionClass(p){
    if (p === "exact_tokens") return "prec";
    if (p === "exact_credits" || p === "logged_credits") return "prec credits";
    return "prec activity";
  }

  function renderToolHead(){
    var head = document.getElementById("toolHead");
    head.innerHTML = "";
    var cols = [
      { key:"toolName", label:t("toolName"), num:false },
      { key:"envId", label:t("env"), num:false },
      { key:"category", label:t("category"), num:false },
      { key:"precision", label:t("precision"), num:false },
      { key:"sessionsCount", label:t("sessions"), num:true },
      { key:"callsCount", label:t("callsTasks"), num:true },
      { key:"totalTokens", label:t("tokens"), num:true },
      { key:"creditsUsed", label:t("credits"), num:true },
      { key:"actualUsd", label:t("value"), num:true },
      { key:"notes", label:t("notes"), num:false }
    ];
    cols.forEach(function(c){
      var th = el("th", c.num ? "num" : "", c.label);
      if (state.toolSort.key === c.key){
        th.appendChild(el("span","arrow", state.toolSort.dir === "asc" ? "▲" : "▼"));
      }
      th.addEventListener("click", function(){
        if (state.toolSort.key === c.key){
          state.toolSort.dir = state.toolSort.dir === "asc" ? "desc" : "asc";
        } else {
          state.toolSort.key = c.key;
          state.toolSort.dir = c.num ? "desc" : "asc";
        }
        renderToolHead();
        renderToolBody(getActiveView());
      });
      head.appendChild(th);
    });
  }

  function filterTools(tools){
    var f = state.toolFilter;
    return tools.filter(function(x){
      if (f === "all") return true;
      if (f === "wsl") return String(x.envId||"").indexOf("wsl") === 0;
      if (f === "exact_credits") return x.precision === "exact_credits" || x.precision === "logged_credits";
      return x.precision === f;
    });
  }
  function sortTools(tools){
    var k = state.toolSort.key, dir = state.toolSort.dir === "asc" ? 1 : -1;
    return tools.slice().sort(function(a,b){
      var av = a[k], bv = b[k];
      if (typeof av === "number" || typeof bv === "number"){
        return ((Number(av)||0) - (Number(bv)||0)) * dir;
      }
      av = String(av||"").toLowerCase(); bv = String(bv||"").toLowerCase();
      return av < bv ? -1*dir : av > bv ? 1*dir : 0;
    });
  }

  function renderToolBody(view){
    var body = document.getElementById("toolBody");
    body.innerHTML = "";
    var tools = filterTools((view || getActiveView()).tools || []);
    tools = sortTools(tools);
    document.getElementById("toolCount").textContent = "("+tools.length+")";
    if (!tools.length){
      var tr = el("tr"); var td = el("td","empty",t("noData")); td.colSpan = 10; tr.appendChild(td); body.appendChild(tr); return;
    }
    tools.forEach(function(x){
      var tr = el("tr");
      tr.appendChild(el("td",null,x.toolName||"—"));
      var envTd = el("td");
      var envPill = el("span","pill env"+(String(x.envId||"").indexOf("wsl")===0?" wsl":""), x.envId||"—");
      envTd.appendChild(envPill); tr.appendChild(envTd);
      tr.appendChild(el("td","muted",x.category||"—"));
      var pTd = el("td");
      pTd.appendChild(el("span","pill "+precisionClass(x.precision), precisionLabel(x.precision)));
      tr.appendChild(pTd);
      tr.appendChild(el("td","num",numFull(x.sessionsCount||0)));
      tr.appendChild(el("td","num",numFull(x.callsCount||0)+" / "+numFull(x.tasksCount||0)));
      tr.appendChild(el("td","num",numFull(x.totalTokens||0)));
      tr.appendChild(el("td","num",creditText(x)));
      tr.appendChild(el("td","num",money(x.costCoverage === "none" ? null : x.actualUsd, x.actualCny)+coverageText(x)));
      tr.appendChild(el("td","muted",x.notes||""));
      body.appendChild(tr);
    });
  }

  function renderModelHead(){
    var head = document.getElementById("modelHead");
    head.innerHTML = "";
    var cols = [
      { label:t("model"), num:false },
      { label:t("vendorLbl"), num:false },
      { label:t("tools"), num:false },
      { label:t("uncachedIn"), num:true },
      { label:t("cacheReadLbl"), num:true },
      { label:t("cacheWriteLbl"), num:true },
      { label:t("outputLbl"), num:true },
      { label:t("unsplitLbl"), num:true },
      { label:t("credits"), num:true },
      { label:t("value"), num:true }
    ];
    cols.forEach(function(c){ head.appendChild(el("th", c.num ? "num" : "", c.label)); });
  }

  function renderModelBody(view){
    var body = document.getElementById("modelBody");
    body.innerHTML = "";
    var models = ((view || getActiveView()).models || []).slice(0,30);
    document.getElementById("modelCount").textContent = "("+models.length+")";
    if (!models.length){
      var tr = el("tr"); var td = el("td","empty",t("noData")); td.colSpan = 10; tr.appendChild(td); body.appendChild(tr); return;
    }
    models.forEach(function(m){
      var tr = el("tr");
      tr.appendChild(el("td",null,m.matchedLabel || m.rawModel || "—"));
      tr.appendChild(el("td","muted",m.vendor||"—"));
      var toolsTd = el("td");
      var tags = el("div","tags");
      (m.tools||[]).slice(0,6).forEach(function(tn){ tags.appendChild(el("span","tag purple",tn)); });
      toolsTd.appendChild(tags); tr.appendChild(toolsTd);
      tr.appendChild(el("td","num",numFull(m.uncachedInputTokens||0)));
      tr.appendChild(el("td","num",numFull(m.cacheReadTokens||0)));
      tr.appendChild(el("td","num",numFull(m.cacheWriteTokens||0)));
      tr.appendChild(el("td","num",numFull(m.outputTokens||0)));
      tr.appendChild(el("td","num",numFull(m.unsplitTokens||0)));
      tr.appendChild(el("td","num",creditText(m)));
      tr.appendChild(el("td","num",money(m.costCoverage === "none" ? null : m.actualUsd, m.actualCny)+coverageText(m)));
      body.appendChild(tr);
    });
  }

  function renderChart(view){
    var host = document.getElementById("chart");
    var axis = document.getElementById("chartAxis");
    host.innerHTML = ""; axis.innerHTML = "";
    var dailyCoverage = document.getElementById("dailyCoverage");
    dailyCoverage.hidden = !(REPORT.summary || {}).hasUndatedUsage;
    dailyCoverage.textContent = view.filtered ? t("undatedFiltered") : t("undatedAll");
    var allSeries = view.dailySeries || [];
    var series = view.filtered ? allSeries : allSeries.slice(-60);
    document.getElementById("dailyCount").textContent = "("+series.length+")";
    if (!series.length){ host.appendChild(el("div","empty",t("noData"))); return; }
    var max = 0;
    series.forEach(function(d){ if ((d.totalTokens||0) > max) max = d.totalTokens||0; });
    if (max <= 0) max = 1;
    series.forEach(function(d){
      var col = el("div","bar-col");
      var h = Math.max(2, Math.round(((d.totalTokens||0)/max)*100));
      var bar = el("div","bar");
      bar.style.height = h + "%";
      col.appendChild(bar);
      var tip = el("div","tip");
      var r1 = el("div","trow"); r1.appendChild(el("span",null,t("day"))); r1.appendChild(el("b",null,d.day||"")); tip.appendChild(r1);
      var r2 = el("div","trow"); r2.appendChild(el("span",null,t("tokens"))); r2.appendChild(el("b",null,numFull(d.totalTokens||0))); tip.appendChild(r2);
      var r3 = el("div","trow"); r3.appendChild(el("span",null,t("value"))); r3.appendChild(el("b",null,money(d.costCoverage==="none"?null:d.knownUsd, d.actualCny))); tip.appendChild(r3);
      var r4 = el("div","trow"); r4.appendChild(el("span",null,t("callsShort"))); r4.appendChild(el("b",null,numFull(d.callsCount||0))); tip.appendChild(r4);
      if ((d.tasksCount||0) > 0 || (d.creditsByTool && d.creditsByTool.length)) {
        var r5 = el("div","trow"); r5.appendChild(el("span",null,t("tasksShort"))); r5.appendChild(el("b",null,numFull(d.tasksCount||0))); tip.appendChild(r5);
        var r6 = el("div","trow"); r6.appendChild(el("span",null,t("creditsShort"))); r6.appendChild(el("b",null,creditText(d))); tip.appendChild(r6);
      }
      col.appendChild(tip);
      host.appendChild(col);
    });
    axis.appendChild(el("span",null,series[0].day||""));
    axis.appendChild(el("span",null,series[series.length-1].day||""));
  }

  function fxRateLabel(){
    var pc = REPORT.pricingCatalog || {};
    var rate = pc.usdToCny || 6.6774;
    var fxDate = pc.fxAsOf || pc.updatedAt || "—";
    return "1 USD = " + rate + " CNY · " + (state.lang === "zh" ? "汇率日期 " : "FX ") + fxDate;
  }

  function renderFxInfo(){
    var elFx = document.getElementById("fxInfo");
    if (elFx) elFx.textContent = fxRateLabel();
  }

  function renderFooter(){
    var host = document.getElementById("footer");
    host.innerHTML = "";
    var lic = REPORT.license || {};
    var licBadge = el("span","badge license"+(lic.active ? "" : " inactive"));
    licBadge.appendChild(el("span","dot"));
    licBadge.appendChild(el("span",null,t("license")+": "+(lic.modeLabel||lic.tier||"—")));
    host.appendChild(licBadge);

    var pc = REPORT.pricingCatalog || {};
    var fxDate = pc.fxAsOf || pc.updatedAt || "—";
    var rate = pc.usdToCny || 6.6774;
    var priceBadge = el("span","badge price");
    priceBadge.appendChild(el("span","dot"));
    priceBadge.appendChild(el("span",null,t("priceCatalog")+": "+(pc.updatedAt||"—")+" · "+numFull(pc.modelCount||0)+" "+t("models")+" · "+t("ratesDate")+": "+(pc.asOf||pc.updatedAt||"—")+" · "+(state.lang==="zh"?"汇率: ":"FX: ")+"1 USD = "+rate+" CNY ("+fxDate+")"));
    host.appendChild(priceBadge);

    var pii = el("span","badge pii");
    pii.appendChild(el("span","dot"));
    pii.appendChild(el("span",null,t("zeroPii")));
    host.appendChild(pii);

    var gen = el("span","dim", t("generated")+": "+(REPORT.generatedAt||"—"));
    host.appendChild(gen);
  }

  function applyI18n(){
    document.documentElement.setAttribute("data-lang", state.lang);
    document.querySelectorAll("[data-i18n]").forEach(function(n){
      var k = n.getAttribute("data-i18n");
      n.textContent = t(k);
    });
  }

  function renderAll(){
    var view = getActiveView();
    applyI18n();
    renderFxInfo();
    renderDateBar();
    renderCoverage();
    renderHero(view);
    renderCreditsBanner(view);
    renderVendors(view);
    renderToolHead();
    renderToolBody(view);
    renderModelHead();
    renderModelBody(view);
    renderChart(view);
    renderFooter();
    renderThemeDrawer();
  }

  document.getElementById("datePresets").addEventListener("click", function(e){
    var b = e.target.closest("button[data-preset]"); if (!b) return;
    var preset = b.getAttribute("data-preset");
    state.datePreset = preset;
    var bounds = presetBounds(preset);
    state.dateFrom = bounds.from;
    state.dateTo = bounds.to;
    renderAll();
  });
  function onCustomDate(){
    var f = document.getElementById("dateFrom").value || null;
    var to = document.getElementById("dateTo").value || null;
    state.dateFrom = f;
    state.dateTo = to;
    state.datePreset = (f || to) ? "custom" : "all";
    renderAll();
  }
  document.getElementById("dateFrom").addEventListener("change", onCustomDate);
  document.getElementById("dateTo").addEventListener("change", onCustomDate);
  document.getElementById("dateReset").addEventListener("click", function(){
    state.datePreset = "all"; state.dateFrom = null; state.dateTo = null;
    renderAll();
  });
  document.getElementById("langSeg").addEventListener("click", function(e){
    var b = e.target.closest("button[data-lang]"); if (!b) return;
    state.lang = b.getAttribute("data-lang");
    this.querySelectorAll("button").forEach(function(x){ x.classList.toggle("active", x === b); });
    renderAll();
  });
  document.getElementById("curSeg").addEventListener("click", function(e){
    var b = e.target.closest("button[data-cur]"); if (!b) return;
    state.currency = b.getAttribute("data-cur");
    this.querySelectorAll("button").forEach(function(x){ x.classList.toggle("active", x === b); });
    renderAll();
  });
  document.getElementById("toolFilters").addEventListener("click", function(e){
    var b = e.target.closest("button[data-filter]"); if (!b) return;
    state.toolFilter = b.getAttribute("data-filter");
    this.querySelectorAll("button").forEach(function(x){ x.classList.toggle("active", x === b); });
    renderToolBody(getActiveView());
  });

  var BUILTIN_THEMES = [
    { id:"auto", name:"Auto (System)", nameZh:"🌗 跟随系统 (自动)", fx:"none", swatches:["#0b0f19","#f4f7fb","#38bdf8"] },
    { id:"dark", name:"Midnight FinOps", nameZh:"🌌 暗夜 FinOps", fx:"none", swatches:["#0b0f19","#121a2b","#38bdf8"] },
    { id:"light", name:"Daylight Clean", nameZh:"☀️ 极简浅色", fx:"none", swatches:["#f4f7fb","#ffffff","#0284c7"] },
    { id:"cyberpunk", name:"Cyberpunk Neon", nameZh:"⚡ 赛博朋克 2077", fx:"scanlines", swatches:["#070312","#ff2a85","#00f5d4"] },
    { id:"anime-sky", name:"Anime Starlight", nameZh:"✨ 星海动漫", fx:"sparkles", swatches:["#10132e","#60a5fa","#f472b6"] },
    { id:"sakura-moe", name:"Sakura Moe", nameZh:"🌸 樱花美少女", fx:"sakura", swatches:["#fff5f9","#ec4899","#a855f7"] },
    { id:"guofeng-ink", name:"Classical Ink Beauty", nameZh:"🏮 古典美人 · 水墨丹青", fx:"ink", swatches:["#faf5ea","#c24136","#2a8c76"] },
    { id:"tang-gold", name:"Tang Dynasty Gold", nameZh:"👑 盛唐霓裳 · 鎏金朱砂", fx:"sparkles", swatches:["#1c0c12","#f5c451","#f43f5e"] },
    { id:"versailles-rose", name:"Versailles Rose (Euro)", nameZh:"🌹 欧洲古典美人 · 凡尔赛玫瑰", fx:"sakura", swatches:["#fbf6f1","#9f2b48","#b68d40"] },
    { id:"nordic-aurora", name:"Nordic Muse Aurora", nameZh:"❄️ 北欧仙女 · 冰川极光", fx:"sparkles", swatches:["#0d1522","#7dd3fc","#e879f9"] },
    { id:"matcha-zen", name:"Kyoto Matcha Zen", nameZh:"🍵 京都抹茶 · 清新治愈", fx:"none", swatches:["#f3f7f0","#2f6f4e","#d9778b"] },
    { id:"vaporwave", name:"Vaporwave Sunset", nameZh:"🌆 蒸汽波 · 落日霓虹", fx:"grid", swatches:["#14092a","#ff6b9d","#00f0ff"] }
  ];
  var THEME_VAR_KEYS = ["--bg","--card","--card2","--border","--cyan","--green","--amber","--purple","--text","--muted","--dim","--radius"];
  var SAFE_COLOR = /^(?:#[0-9a-fA-F]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\))$/;
  var SAFE_RADIUS = /^\d{1,2}px$/;
  var SAFE_FX = { none:1, scanlines:1, sparkles:1, sakura:1, grid:1, ink:1 };
  var EMBEDDED_PACKS = [];
  try { EMBEDDED_PACKS = JSON.parse((document.getElementById("radar-themes") || {}).textContent || "[]"); } catch(e){ EMBEDDED_PACKS = []; }

  function sanitizePack(raw){
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    if (raw.schema !== "agent-radar-theme-v1") return null;
    if (typeof raw.id !== "string" || !/^[a-z0-9][a-z0-9_-]{1,39}$/.test(raw.id)) return null;
    if (BUILTIN_THEMES.some(function(b){ return b.id === raw.id; })) return null;
    var name = String(raw.name || "").trim().slice(0, 40);
    if (!name) return null;
    var nameZh = String(raw.nameZh || name).trim().slice(0, 40);
    if (!raw.vars || typeof raw.vars !== "object") return null;
    var vars = {};
    for (var i = 0; i < THEME_VAR_KEYS.length; i++){
      var k = THEME_VAR_KEYS[i];
      if (!Object.prototype.hasOwnProperty.call(raw.vars, k)) continue;
      var v = String(raw.vars[k] || "").trim();
      if (k === "--radius" ? !SAFE_RADIUS.test(v) : !SAFE_COLOR.test(v)) return null;
      vars[k] = v;
    }
    if (!vars["--bg"] || !vars["--card"] || !vars["--text"]) return null;
    return {
      schema: "agent-radar-theme-v1", id: raw.id, name: name, nameZh: nameZh,
      colorScheme: raw.colorScheme === "light" ? "light" : "dark",
      fx: SAFE_FX[raw.fx] ? raw.fx : "none",
      vars: vars,
      swatches: [vars["--bg"], vars["--cyan"] || vars["--purple"] || vars["--text"], vars["--purple"] || vars["--card"]]
    };
  }
  function loadStoredPacks(){
    try {
      var list = JSON.parse(localStorage.getItem("radar_custom_themes_v1") || "[]");
      return Array.isArray(list) ? list.map(sanitizePack).filter(Boolean) : [];
    } catch(e){ return []; }
  }
  function saveStoredPacks(list){
    try { localStorage.setItem("radar_custom_themes_v1", JSON.stringify(list)); } catch(e){}
  }
  function allThemes(){
    var seen = {}, res = [];
    BUILTIN_THEMES.forEach(function(b){ seen[b.id] = 1; res.push(Object.assign({ builtin:true }, b)); });
    EMBEDDED_PACKS.map(sanitizePack).filter(Boolean).forEach(function(p){ if (!seen[p.id]) { seen[p.id] = 1; res.push(Object.assign({ localFolder:true }, p)); } });
    loadStoredPacks().forEach(function(p){ if (!seen[p.id]) { seen[p.id] = 1; res.push(Object.assign({ installed:true }, p)); } });
    return res;
  }
  var activeThemeId = "auto";
  try { activeThemeId = localStorage.getItem("radar_theme_id") || "auto"; } catch(e){ activeThemeId = "auto"; }

  function applyTheme(id){
    var list = allThemes();
    var found = list.find(function(x){ return x.id === id; }) || list[0];
    activeThemeId = found.id;
    try { localStorage.setItem("radar_theme_id", activeThemeId); } catch(e){}
    var root = document.documentElement;
    THEME_VAR_KEYS.forEach(function(k){ root.style.removeProperty(k); });
    if (found.builtin) {
      root.setAttribute("data-theme", found.id);
    } else {
      root.setAttribute("data-theme", found.colorScheme === "light" ? "light" : "dark");
      Object.keys(found.vars || {}).forEach(function(k){ root.style.setProperty(k, found.vars[k]); });
    }
    root.setAttribute("data-fx", found.fx || "none");
    renderThemeDrawer();
  }
  function renderThemeDrawer(){
    var host = document.getElementById("themeList");
    if (!host) return;
    host.innerHTML = "";
    allThemes().forEach(function(th){
      var row = el("button","td-item"+(th.id === activeThemeId ? " active" : ""));
      row.type = "button";
      var sw = el("span","td-swatches");
      (th.swatches || []).slice(0,3).forEach(function(col){
        var dot = el("span","td-sw");
        dot.style.background = col;
        sw.appendChild(dot);
      });
      row.appendChild(sw);
      row.appendChild(el("span","td-name", state.lang === "zh" ? (th.nameZh || th.name) : th.name));
      if (th.installed) {
        var del = el("span","td-del","✕");
        del.setAttribute("title", state.lang === "zh" ? "卸载皮肤包" : "Uninstall pack");
        del.addEventListener("click", function(ev){
          ev.stopPropagation();
          var next = loadStoredPacks().filter(function(p){ return p.id !== th.id; });
          saveStoredPacks(next);
          if (activeThemeId === th.id) applyTheme("auto"); else renderThemeDrawer();
        });
        row.appendChild(del);
      }
      row.addEventListener("click", function(){ applyTheme(th.id); });
      host.appendChild(row);
    });
  }
  var themeFab = document.getElementById("themeFab");
  var themeDrawer = document.getElementById("themeDrawer");
  var themeMsg = document.getElementById("themeMsg");
  function setDrawerOpen(open){
    if (!themeDrawer || !themeFab) return;
    themeDrawer.hidden = !open;
    themeFab.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) renderThemeDrawer();
  }
  if (themeFab) themeFab.addEventListener("click", function(){ setDrawerOpen(themeDrawer.hidden); });
  var themeClose = document.getElementById("themeClose");
  if (themeClose) themeClose.addEventListener("click", function(){ setDrawerOpen(false); });
  document.addEventListener("click", function(e){
    if (themeDrawer && !themeDrawer.hidden && !themeDrawer.contains(e.target) && e.target !== themeFab && !themeFab.contains(e.target)) {
      setDrawerOpen(false);
    }
  });
  var importBtn = document.getElementById("themeImportBtn");
  var importInput = document.getElementById("themeImportInput");
  if (importBtn && importInput) {
    importBtn.addEventListener("click", function(){ importInput.value = ""; importInput.click(); });
    importInput.addEventListener("change", function(){
      var file = importInput.files && importInput.files[0];
      if (!file) return;
      if (file.size > 32768) { themeMsg.textContent = state.lang === "zh" ? "皮肤包过大 (最大 32KB)" : "Theme pack too large (max 32KB)"; return; }
      var reader = new FileReader();
      reader.onload = function(){
        try {
          var pack = sanitizePack(JSON.parse(String(reader.result || "")));
          if (!pack) { themeMsg.textContent = state.lang === "zh" ? "皮肤包格式或颜色不合法" : "Invalid theme pack schema or colors"; return; }
          var list = loadStoredPacks().filter(function(p){ return p.id !== pack.id; });
          list.push(pack);
          saveStoredPacks(list);
          themeMsg.textContent = (state.lang === "zh" ? "已安装皮肤包：" : "Installed pack: ") + (state.lang === "zh" ? pack.nameZh : pack.name);
          applyTheme(pack.id);
        } catch(err){
          themeMsg.textContent = state.lang === "zh" ? "JSON 解析失败" : "Invalid JSON file";
        }
      };
      reader.readAsText(file);
    });
  }
  var exportBtn = document.getElementById("themeExportBtn");
  if (exportBtn) {
    exportBtn.addEventListener("click", function(){
      var tpl = {
        schema: "agent-radar-theme-v1",
        id: "my-custom-pack",
        name: "My Custom Theme",
        nameZh: "我的自定义皮肤",
        colorScheme: "dark",
        fx: "sparkles",
        vars: {
          "--bg":"#0c0716","--card":"#160e29","--card2":"#110a21","--border":"#3b2166",
          "--cyan":"#39ff14","--green":"#22c55e","--amber":"#ff9e00","--purple":"#a855f7",
          "--text":"#f3e8ff","--muted":"#b8a3d9","--dim":"#7c65a6","--radius":"14px"
        }
      };
      var blob = new Blob([JSON.stringify(tpl, null, 2)], { type: "application/json" });
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "my-custom.radar-theme.json";
      a.click();
      setTimeout(function(){ URL.revokeObjectURL(a.href); }, 1000);
      themeMsg.textContent = state.lang === "zh" ? "已导出皮肤包模板（亦可放入 ~/.agent-radar/themes/ 自动加载）" : "Template exported (also auto-loads from ~/.agent-radar/themes/)";
    });
  }
  if (window.matchMedia) {
    var mq = window.matchMedia("(prefers-color-scheme: light)");
    if (mq && mq.addEventListener) mq.addEventListener("change", function(){ if (activeThemeId === "auto") applyTheme("auto"); });
  }

  applyTheme(activeThemeId);
  renderAll();
})();
</script>
</body>
</html>`;
  if (refreshToken) html = html.replace('</body>', `<button id="radar-refresh" type="button" style="position:fixed;right:20px;bottom:20px;padding:9px 16px;border-radius:999px;background:var(--card);color:var(--text);border:1px solid var(--border);font-size:12.5px;font-weight:600;cursor:pointer;box-shadow:var(--shadow);backdrop-filter:blur(10px);z-index:60">⟳ 重新扫描 / Rescan</button><script>
document.getElementById('radar-refresh').addEventListener('click', async function(){
  this.disabled = true;
  try { const response = await fetch('/api/refresh', {method:'POST', headers:{'x-radar-refresh':'${refreshToken}'}, credentials:'same-origin'});
    if (response.ok) { location.reload(); return; }
    this.textContent = response.status === 429 ? '请稍后刷新 / Wait before rescanning' : '刷新未完成 / Refresh unavailable';
  } catch { this.textContent = '刷新未完成 / Refresh unavailable'; }
  this.disabled = false;
});
</script></body>`);
  return html.replace(CSP, `<meta http-equiv="Content-Security-Policy" content="${dashboardCsp(html)}" />`);
}
