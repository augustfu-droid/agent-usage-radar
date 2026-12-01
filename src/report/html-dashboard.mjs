import crypto from 'node:crypto';
import { projectPublicReport } from '../utils/sanitize.mjs';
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

export function renderHtmlDashboard(report, { refreshToken } = {}) {
  const data = safeJsonEmbed(projectPublicReport(report));
  if (refreshToken !== undefined && !/^[a-f0-9]{64}$/.test(refreshToken)) throw new Error('UI_CONFIG_INVALID');

  let html = `<!DOCTYPE html>
<html lang="zh" data-lang="zh" data-currency="usd">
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
}
*{box-sizing:border-box}
html,body{margin:0;padding:0}
body{
  background:
    radial-gradient(1200px 600px at 10% -10%, rgba(56,189,248,.10), transparent 60%),
    radial-gradient(1000px 500px at 90% 0%, rgba(168,85,247,.10), transparent 55%),
    radial-gradient(900px 500px at 50% 110%, rgba(34,197,94,.08), transparent 60%),
    var(--bg);
  color:var(--text);
  font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,"PingFang SC","Microsoft YaHei",sans-serif;
  font-size:14px; line-height:1.5; min-height:100vh;
  -webkit-font-smoothing:antialiased;
}
.wrap{max-width:1360px;margin:0 auto;padding:20px 22px 60px}
.topbar{
  position:sticky;top:0;z-index:50;
  display:flex;align-items:center;gap:14px;flex-wrap:wrap;
  padding:14px 18px;margin:0 0 22px;
  background:rgba(18,26,43,.72);
  backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);
  border:1px solid var(--border);border-radius:var(--radius);
  box-shadow:0 8px 30px rgba(0,0,0,.35);
}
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
.hero{display:grid;grid-template-columns:repeat(5,1fr);gap:14px;margin-bottom:26px}
@media(max-width:1180px){.hero{grid-template-columns:repeat(3,1fr)}}
@media(max-width:760px){.hero{grid-template-columns:repeat(2,1fr)}}
@media(max-width:480px){.hero{grid-template-columns:1fr}}
.kpi{
  position:relative;overflow:hidden;
  background:linear-gradient(160deg,rgba(18,26,43,.95),rgba(15,22,38,.95));
  border:1px solid var(--border);border-radius:var(--radius);
  padding:16px 16px 14px;
  box-shadow:0 6px 24px rgba(0,0,0,.28);
}
.kpi::before{content:"";position:absolute;inset:0;border-radius:var(--radius);padding:1px;
  background:linear-gradient(135deg,rgba(56,189,248,.35),transparent 40%,transparent 60%,rgba(168,85,247,.30));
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
.vendor{background:linear-gradient(160deg,rgba(18,26,43,.95),rgba(15,22,38,.95));border:1px solid var(--border);border-radius:var(--radius);padding:14px}
.vendor .vname{font-weight:700;font-size:14px;display:flex;justify-content:space-between;align-items:center;gap:8px}
.vendor .vname .vtok{color:var(--cyan);font-size:12px;font-weight:600;font-variant-numeric:tabular-nums}
.vendor .vrow{display:flex;justify-content:space-between;font-size:12px;color:var(--muted);margin-top:8px;font-variant-numeric:tabular-nums}
.vendor .vrow b{color:var(--text);font-weight:600}
.tags{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}
.tag{font-size:10.5px;padding:2px 8px;border-radius:999px;background:rgba(56,189,248,.10);color:var(--cyan);border:1px solid rgba(56,189,248,.25);font-weight:600}
.tag.purple{background:rgba(168,85,247,.10);color:var(--purple);border-color:rgba(168,85,247,.25)}
.tag.green{background:rgba(34,197,94,.10);color:var(--green);border-color:rgba(34,197,94,.25)}
.tag.amber{background:rgba(245,158,11,.10);color:var(--amber);border-color:rgba(245,158,11,.25)}
.filters{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px}
.filters button{
  appearance:none;font-family:inherit;cursor:pointer;
  background:var(--card2);border:1px solid var(--border);color:var(--muted);
  padding:6px 13px;border-radius:999px;font-size:12px;font-weight:600;transition:all .16s;
}
.filters button:hover{color:var(--text);border-color:#2f4266}
.filters button.active{background:linear-gradient(135deg,rgba(56,189,248,.20),rgba(168,85,247,.20));color:#fff;border-color:rgba(56,189,248,.45)}
.tablewrap{overflow-x:auto;border:1px solid var(--border);border-radius:var(--radius);background:var(--card)}
table{width:100%;border-collapse:collapse;font-size:12.5px;min-width:900px}
thead th{
  position:sticky;top:0;background:#0f1626;color:var(--muted);
  text-align:left;font-weight:600;font-size:11px;text-transform:uppercase;letter-spacing:.5px;
  padding:11px 12px;border-bottom:1px solid var(--border);white-space:nowrap;cursor:pointer;user-select:none;
}
thead th:hover{color:var(--text)}
thead th .arrow{color:var(--cyan);margin-left:4px;font-size:10px}
tbody td{padding:10px 12px;border-bottom:1px solid rgba(34,48,74,.55);vertical-align:middle;font-variant-numeric:tabular-nums}
tbody tr:last-child td{border-bottom:0}
tbody tr:hover{background:rgba(56,189,248,.04)}
.num{text-align:right;font-variant-numeric:tabular-nums}
.pill{display:inline-block;font-size:10.5px;padding:2px 8px;border-radius:999px;font-weight:600;border:1px solid}
.pill.env{background:rgba(56,189,248,.10);color:var(--cyan);border-color:rgba(56,189,248,.25)}
.pill.env.wsl{background:rgba(168,85,247,.10);color:var(--purple);border-color:rgba(168,85,247,.25)}
.pill.prec{background:rgba(34,197,94,.10);color:var(--green);border-color:rgba(34,197,94,.25)}
.pill.prec.credits{background:rgba(245,158,11,.10);color:var(--amber);border-color:rgba(245,158,11,.25)}
.pill.prec.activity{background:rgba(139,160,191,.10);color:var(--muted);border-color:rgba(139,160,191,.25)}
.muted{color:var(--muted)}
.dim{color:var(--dim)}
.chart{display:flex;align-items:flex-end;gap:4px;height:200px;padding:14px 6px 0;border:1px solid var(--border);border-radius:var(--radius);background:var(--card);overflow-x:auto}
.bar-col{flex:1 1 0;min-width:8px;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;height:100%;position:relative;cursor:pointer}
.bar-col .bar{width:100%;max-width:34px;border-radius:4px 4px 0 0;background:linear-gradient(180deg,var(--cyan),rgba(56,189,248,.35));transition:filter .15s;min-height:2px}
.bar-col:hover .bar{filter:brightness(1.35)}
.bar-col .tip{
  position:absolute;bottom:calc(100% + 6px);left:50%;transform:translateX(-50%);
  background:#0a1220;border:1px solid var(--border);border-radius:8px;padding:8px 10px;
  font-size:11px;white-space:nowrap;color:var(--text);pointer-events:none;opacity:0;transition:opacity .15s;
  box-shadow:0 8px 24px rgba(0,0,0,.5);z-index:20;font-variant-numeric:tabular-nums;
}
.bar-col:hover .tip{opacity:1}
.bar-col .tip b{color:var(--cyan)}
.bar-col .tip .trow{display:flex;justify-content:space-between;gap:14px}
.chart-axis{display:flex;justify-content:space-between;font-size:10.5px;color:var(--dim);padding:6px 8px 0}
.coverage{margin:0 0 16px;padding:10px 12px;border:1px solid var(--border);border-radius:var(--radius);color:var(--text);background:var(--card)}
.daily-note{margin-top:8px;color:var(--muted);font-size:12px}
.footer{margin-top:40px;padding-top:20px;border-top:1px solid var(--border);display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between;font-size:12px;color:var(--muted)}
.badge{display:inline-flex;align-items:center;gap:6px;padding:5px 11px;border-radius:999px;border:1px solid var(--border);background:var(--card2);font-weight:600;font-size:11.5px}
.badge .dot{width:7px;height:7px;border-radius:50%}
.badge.license .dot{background:var(--green);box-shadow:0 0 8px var(--green)}
.badge.license.inactive .dot{background:var(--amber);box-shadow:0 0 8px var(--amber)}
.badge.pii .dot{background:var(--cyan);box-shadow:0 0 8px var(--cyan)}
.badge.price .dot{background:var(--purple);box-shadow:0 0 8px var(--purple)}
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
    <div class="seg" id="curSeg">
      <button data-cur="usd" class="active">$ USD</button>
      <button data-cur="cny">¥ RMB</button>
    </div>
  </div>

  <div class="coverage" id="coverage" role="status" hidden></div>
  <div class="hero" id="hero"></div>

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

<script id="radar-data" type="application/json">${data}</script>
<script>
(function(){
  "use strict";
  var REPORT = {};
  try { REPORT = JSON.parse(document.getElementById("radar-data").textContent || "{}"); } catch(e){ REPORT = {}; }

  var state = { lang: "zh", currency: "usd", toolFilter: "all", toolSort: { key: "totalTokens", dir: "desc" } };

  var I18N = {
    zh: {
      secVendors:"供应商明细", secTools:"工具排行榜", secModels:"跨工具模型排行", secDaily:"每日活跃度",
      fAll:"全部", fTokens:"精确 Token", fCredits:"精确积分", fActivity:"仅活跃度", fWsl:"WSL",
      kpiTokens:"总 Token 数", kpiValue:"已知费用与估值", kpiCache:"Prompt 缓存节省", kpiCredits:"按工具分列积分", kpiTools:"检测到的生态工具",
      uncached:"未缓存", cacheRead:"缓存读取", output:"输出",
      cacheHit:"缓存命中率", tasks:"个 AIGC 任务", envs:"环境", duration:"耗时",
      vendor:"供应商", tools:"工具", calls:"调用", tasksLbl:"任务", tokens:"Token", credits:"积分", value:"价值",
      toolName:"工具", env:"环境", category:"类别", precision:"精度", sessions:"会话", callsTasks:"调用/任务", notes:"备注",
      model:"模型", vendorLbl:"供应商", uncachedIn:"未缓存输入", cacheReadLbl:"缓存读取", cacheWriteLbl:"缓存写入", unsplitLbl:"未拆分", outputLbl:"输出",
      exactTokens:"精确 Token", exactCredits:"精确积分", activityOnly:"仅活跃度",
      license:"许可证", priceCatalog:"价格目录", models:"个模型", ratesDate:"费率日期",
      zeroPii:"零 PII · 仅本地", generated:"生成于", noData:"暂无数据",
      day:"日期", callsShort:"调用", tasksShort:"任务", creditsShort:"积分"
    },
    en: {
      secVendors:"Vendor Breakdown", secTools:"Tool Leaderboard", secModels:"Top Models Cross-Tool", secDaily:"Daily Activity",
      fAll:"All", fTokens:"Exact Tokens", fCredits:"Exact Credits", fActivity:"Activity", fWsl:"WSL",
      kpiTokens:"Total Tokens", kpiValue:"Known Costs & Estimates", kpiCache:"Prompt Cache Savings", kpiCredits:"Credits by Tool", kpiTools:"Detected Ecosystem Tools",
      uncached:"Uncached", cacheRead:"Cache Read", output:"Output",
      cacheHit:"Cache Hit Ratio", tasks:"AIGC tasks", envs:"Environments", duration:"Duration",
      vendor:"Vendor", tools:"Tools", calls:"Calls", tasksLbl:"Tasks", tokens:"Tokens", credits:"Credits", value:"Value",
      toolName:"Tool", env:"Env", category:"Category", precision:"Precision", sessions:"Sessions", callsTasks:"Calls/Tasks", notes:"Notes",
      model:"Model", vendorLbl:"Vendor", uncachedIn:"Uncached In", cacheReadLbl:"Cache Read", cacheWriteLbl:"Cache Write", unsplitLbl:"Unsplit", outputLbl:"Output",
      exactTokens:"Exact Tokens", exactCredits:"Exact Credits", activityOnly:"Activity Only",
      license:"License", priceCatalog:"Price Catalog", models:"models", ratesDate:"Rates date",
      zeroPii:"Zero-PII · Local Only", generated:"Generated", noData:"No data",
      day:"Day", callsShort:"Calls", tasksShort:"Tasks", creditsShort:"Credits"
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
      var c = (cny !== undefined && cny !== null) ? cny : (usd || 0) * (REPORT.pricingCatalog && REPORT.pricingCatalog.usdToCny || 7.15);
      return "¥" + Number(c).toFixed(2);
    }
    return "$" + Number(usd || 0).toFixed(2);
  }
  function pct(n){ return (Number(n||0)).toFixed(1) + "%"; }
  function creditText(row){
    var parts = row.creditTotals || row.creditsByTool;
    if (parts && parts.length) return parts.map(function(c){ return (c.toolName||c.toolId||"")+": "+numFull(c.creditsUsed)+" "+(c.creditUnitLabel||"")+(c.unknownCreditCount>0?" + ?":""); }).join(" · ");
    var n = row.totalCreditsUsed !== undefined ? row.totalCreditsUsed : row.creditsUsed;
    return (n === null ? "—" : numFull(n||0))+(row.unknownCreditCount>0?" + ?":"");
  }
  function coverageText(row){
    if (row.costCoverage === "partial") return state.lang === "zh" ? " · 部分用量未计价" : " · Partly unpriced";
    if (row.costCoverage === "none") return state.lang === "zh" ? " · 费用未知" : " · Cost unknown";
    return "";
  }

  function el(tag, cls, text){
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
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

  function renderHero(){
    var s = REPORT.summary || {};
    var host = document.getElementById("hero");
    host.innerHTML = "";
    var cards = [
      { cls:"cyan", label:t("kpiTokens"), value:num(s.totalTokens||0),
        sub: t("uncached")+" "+num(s.uncachedInputTokens||0)+" · "+t("cacheRead")+" "+num(s.cacheReadTokens||0)+" · "+t("cacheWriteLbl")+" "+num(s.cacheWriteTokens||0)+" · "+t("output")+" "+num(s.outputTokens||0)+" · "+t("unsplitLbl")+" "+num(s.unsplitTokens||0) },
      { cls:"green", label:t("kpiValue"), value:money(s.costCoverage === "none" ? null : s.totalActualUsd, s.totalActualCny),
        sub: (state.lang === "zh" ? "记录 " : "Recorded ")+money(s.totalRecordedUsd)+" · "+
          (state.lang === "zh" ? "估值 " : "Estimated ")+money(s.totalEstimatedUsd)+coverageText(s) },
      { cls:"amber", label:t("kpiCache"), value:money(s.totalCacheSavedUsd||0, s.totalCacheSavedCny||0),
        sub: t("cacheHit")+" "+pct(s.cacheHitRatioPct||0) },
      { cls:"purple", label:t("kpiCredits"), value:creditText(s),
        sub: numFull(s.totalTasks||0)+" "+t("tasks") },
      { cls:"cyan", label:t("kpiTools"), value:numFull(s.detectedToolCount||0),
        sub: t("envs")+": "+((s.environmentsScanned||[]).join(", ")||"—")+" · "+numFull(REPORT.durationMs||0)+" ms" }
    ];
    cards.forEach(function(c){
      var k = el("div","kpi "+c.cls);
      k.appendChild(el("div","label",c.label));
      k.appendChild(el("div","value",c.value));
      k.appendChild(el("div","sub",c.sub));
      host.appendChild(k);
    });
  }

  function renderVendors(){
    var host = document.getElementById("vendors");
    host.innerHTML = "";
    var vendors = REPORT.vendors || [];
    document.getElementById("vendorCount").textContent = "("+vendors.length+")";
    if (!vendors.length){ host.appendChild(el("div","empty",t("noData"))); return; }
    vendors.forEach(function(v){
      var card = el("div","vendor");
      var name = el("div","vname");
      name.appendChild(el("span",null,v.vendor||"—"));
      name.appendChild(el("span","vtok",num(v.totalTokens||0)+" tok"));
      card.appendChild(name);
      var r1 = el("div","vrow");
      r1.appendChild(el("span",null,t("value")));
      r1.appendChild(el("b",null,money(v.costCoverage === "none" ? null : v.actualUsd, v.actualCny)+coverageText(v)));
      card.appendChild(r1);
      var r2 = el("div","vrow");
      r2.appendChild(el("span",null,t("credits")));
      r2.appendChild(el("b",null,creditText(v)));
      card.appendChild(r2);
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
        renderToolBody();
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

  function renderToolBody(){
    var body = document.getElementById("toolBody");
    body.innerHTML = "";
    var tools = filterTools(REPORT.tools || []);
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

  function renderModelBody(){
    var body = document.getElementById("modelBody");
    body.innerHTML = "";
    var models = (REPORT.models || []).slice(0,30);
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

  function renderChart(){
    var host = document.getElementById("chart");
    var axis = document.getElementById("chartAxis");
    host.innerHTML = ""; axis.innerHTML = "";
    var dailyCoverage = document.getElementById("dailyCoverage");
    dailyCoverage.hidden = !(REPORT.summary || {}).hasUndatedUsage;
    dailyCoverage.textContent = state.lang === "zh" ? "部分用量缺少事件日期，仅纳入总计。" : "Usage without event dates appears in totals only.";
    var series = (REPORT.dailySeries || []).slice(-30);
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
      var r3 = el("div","trow"); r3.appendChild(el("span",null,t("callsShort"))); r3.appendChild(el("b",null,numFull(d.callsCount||0))); tip.appendChild(r3);
      var r4 = el("div","trow"); r4.appendChild(el("span",null,t("tasksShort"))); r4.appendChild(el("b",null,numFull(d.tasksCount||0))); tip.appendChild(r4);
      var r5 = el("div","trow"); r5.appendChild(el("span",null,t("creditsShort"))); r5.appendChild(el("b",null,creditText(d))); tip.appendChild(r5);
      col.appendChild(tip);
      host.appendChild(col);
    });
    axis.appendChild(el("span",null,series[0].day||""));
    axis.appendChild(el("span",null,series[series.length-1].day||""));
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
    var priceBadge = el("span","badge price");
    priceBadge.appendChild(el("span","dot"));
    priceBadge.appendChild(el("span",null,t("priceCatalog")+": "+(pc.updatedAt||"—")+" · "+numFull(pc.modelCount||0)+" "+t("models")+" · "+t("ratesDate")+": "+(pc.asOf||pc.updatedAt||"—")));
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
    applyI18n();
    renderCoverage();
    renderHero();
    renderVendors();
    renderToolHead();
    renderToolBody();
    renderModelHead();
    renderModelBody();
    renderChart();
    renderFooter();
  }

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
    renderToolBody();
  });

  renderAll();
})();
</script>
</body>
</html>`;
  if (refreshToken) html = html.replace('</body>', `<button id="radar-refresh" type="button" style="position:fixed;right:18px;bottom:18px;padding:10px">⟳ 重新扫描 / Rescan</button><script>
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
