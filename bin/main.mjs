#!/usr/bin/env node
/**
 * Agent Usage Radar CLI.
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { runFullScan, validateDateRange } from '../src/engine/scan-all.mjs';
import { PRICE_FEED_SCHEMA_UNSUPPORTED, PRICING_SCHEMA_VERSION, syncPricingCatalog } from '../src/pricing/catalog.mjs';
import { loadOrInitLicenseState, peekLicenseState, activateBuyoutLicense, PRO_UPGRADE_NOTICE, trialReminder, scanClosingNote, clampFreeExportRange, freeExportNote } from '../src/license/trial-and-buyout.mjs';
import { assertZeroPii, publicLicenseStatus } from '../src/utils/sanitize.mjs';
import { startMcpServer } from '../src/mcp/server.mjs';
import { computeBudgetForecast, formatBudgetTerminal } from '../src/budget/forecast.mjs';

const commands = {
  scan: ['no-wsl', 'from', 'to'],
  budget: ['monthly', 'daily', 'window', 'recorded-only', 'json', 'no-wsl'],
  html: ['out', 'no-wsl', 'from', 'to'],
  json: ['out', 'no-wsl', 'from', 'to'],
  'sync-prices': [], status: [], activate: [], ui: ['port', 'no-open', 'no-wsl'],
  mcp: [], help: [],
};
const stringFlags = new Set(['out', 'port', 'from', 'to', 'monthly', 'daily', 'window']);

const errorByCommand = {
  scan: 'Scan failed. Run status to check the local installation.',
  budget: 'Budget forecast failed. Check local storage and budget flags.',
  json: 'JSON export failed. Check local storage and the destination.',
  html: 'HTML export failed. Check local storage and the destination.',
  status: 'License status unavailable.',
  activate: 'Activation failed. Check signed license and issuer availability.',
  ui: 'Dashboard failed to start. Check whether the selected local port is available.',
  mcp: 'MCP server failed.',
  'sync-prices': 'Price sync failed. The previous catalog is still available if it is valid.',
};

const needPro = () => Boolean(loadOrInitLicenseState().active);

/** Print the trial reminder on a reminder day, while the trial still works.
 * Written to stderr so a JSON or HTML report on stdout stays machine-readable,
 * and skipped for `status` because that command already prints the full state.
 */
function maybeRemindTrial(command) {
  if (command === 'status' || command === 'activate' || command === 'help') return;
  const notice = trialReminder(peekLicenseState());
  if (notice) console.error(notice);
}
const currency = (n) => n.toFixed(2);
const formatCredits = (n) => n.toLocaleString(undefined, { maximumFractionDigits: 4 });

function fmtNum(n) {
  if (n >= 1e9) return `${(n / 1e9).toFixed(3)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(Math.round(n));
}

function printTerminalSummary(report) {
  const s = report.summary;
  console.log('\n================================================================================');
  console.log(' KESTREL AGENT USAGE RADAR — Local AI Usage & Credit Audit');
  console.log('================================================================================');
  console.log(` License       : ${report.license.modeLabel}`);
  console.log(` Price Catalog : ${report.pricingCatalog.updatedAt} (${report.pricingCatalog.modelCount} models, ${report.pricingCatalog.sourceType}) | Rates date: ${report.pricingCatalog.asOf ?? report.pricingCatalog.updatedAt}`);
  console.log(` Environments  : ${s.environmentsScanned.join(', ')} (${report.durationMs}ms)`);
  if (report.dateRange) {
    console.log(` Date Range    : ${report.dateRange.from ?? '...'} -> ${report.dateRange.to ?? '...'}${s.hasUndatedUsage ? ' (undated records excluded)' : ''}`);
  }
  console.log(` Tools Found   : ${s.detectedToolCount} | Sessions: ${s.totalSessions} | Calls: ${s.totalCalls} | AIGC Tasks: ${s.totalTasks}`);
  console.log(` Total Tokens  : ${fmtNum(s.totalTokens)} (Uncached In: ${fmtNum(s.uncachedInputTokens)}, Cache Read: ${fmtNum(s.cacheReadTokens)}, Cache Write: ${fmtNum(s.cacheWriteTokens)}, Out: ${fmtNum(s.outputTokens)}, Unsplit: ${fmtNum(s.unsplitTokens)})`);
  console.log(` Cache Savings : $${currency(s.totalCacheSavedUsd)} (¥${currency(s.totalCacheSavedCny)}) estimated | Input hit ratio: ${s.cacheHitRatioPct}%`);
  console.log(` Known Value   : $${currency(s.totalActualUsd)} (¥${currency(s.totalActualCny)}) | Recorded: $${currency(s.totalRecordedUsd)} | Estimated: $${currency(s.totalEstimatedUsd)}`);
  console.log(` Unpriced      : ${fmtNum(s.unpricedTokens)} tokens | ${fmtNum(s.unpricedActivityCount)} activity records`);
  for (const credits of s.creditsByTool) {
    const missing = credits.unknownCreditCount ? ` | ${credits.unknownCreditCount} task records missing credit values` : '';
    console.log(` AIGC Credits  : ${credits.toolName} ${formatCredits(credits.creditsUsed)} logged (${formatCredits(credits.unpricedCredits)} unpriced)${missing}`);
  }
  if (report.ledgerStatus) console.log(` History Rows  : ${report.ledgerStatus.ledgerRows}`);
  if (s.sourceCoverageIncomplete) console.log(' Coverage      : Some sources are incomplete or have no measured usage.');
  for (const { scope, kind, envId, count } of report.warnings) {
    console.log(` Warning       : ${scope} (${kind})${envId ? ` [${envId}]` : ''}${count ? ` ×${count}` : ''}`);
  }
  console.log('--------------------------------------------------------------------------------');
  // A new user with nothing detected used to get two identical dashed rules and an
  // empty "TOP VENDORS" heading, which reads like the tool is broken. Say what was
  // searched and how to widen it instead.
  const noToolsFound = report.tools.length === 0;
  if (noToolsFound) {
    console.log(' No agent usage found in the default locations.');
    console.log('   • Agents this scan looks for include Codex, Claude Code, Cursor,');
    console.log('     Windsurf, Cline/Roo, Aider, Zed, Antigravity, Copilot, Qoder, Trae,');
    console.log('     Kimi, LM Studio, Dreamina, Volcengine Ark and MiniMax.');
    console.log('   • Nothing is uploaded; an empty result means empty local logs, not an error.');
  } else {
    for (const tool of report.tools) {
      let metric;
      if (tool.precision === 'activity_only') {
        metric = tool.unpricedActivityCount
          ? `${fmtNum(tool.unpricedActivityCount)} activity records`
          : tool.notes || 'Detected; no measured activity';
      } else if (tool.precision === 'logged_credits' || tool.precision === 'exact_credits') {
        metric = `${formatCredits(tool.creditsUsed)} logged credits (${tool.tasksCount} tasks)`;
      } else {
        metric = `${fmtNum(tool.totalTokens)} tok | $${currency(tool.actualUsd)} known | ${fmtNum(tool.unpricedTokens)} unpriced tok`;
      }
      console.log(`  [${tool.envId}] ${tool.toolName.padEnd(32)} ${metric}`);
    }
    console.log('--------------------------------------------------------------------------------');
    console.log(' TOP VENDORS');
    for (const vendor of report.vendors.slice(0, 12)) {
      console.log(`  ${vendor.vendor.padEnd(22)} Tokens: ${fmtNum(vendor.totalTokens).padStart(9)} | Known: $${currency(vendor.actualUsd)} | Unpriced: ${fmtNum(vendor.unpricedTokens)} tok`);
    }
  }
  console.log('================================================================================');
  // The scan just printed the money. This is the one moment the user cares what
  // else the tool can do, so the closing note goes here rather than after a
  // command that has already been refused.
  const closing = scanClosingNote(peekLicenseState(), s.totalActualUsd);
  if (closing) console.log(closing + '\n');
}

function showHelp() {
  console.log(`
Agent Usage Radar

Usage:
  agent-radar scan [--no-wsl] [--from YYYY-MM-DD] [--to YYYY-MM-DD]
                                             Terminal usage summary (free)
  agent-radar budget --monthly <USD> [--daily <USD>] [--window 7] [--recorded-only] [--json]
                                             Burn-rate & overrun forecast (Trial / Pro)
  agent-radar json [--out file.json] [--from YYYY-MM-DD] [--to YYYY-MM-DD]
                                             Zero-PII JSON export (free: last 7 days)
  agent-radar sync-prices [url]              Update local pricing catalog (free)
  agent-radar status                         Show local trial or licensed status (free)
  agent-radar activate <signed-key>          Activate a supported signed license
  agent-radar html [--out file.html]         Offline bilingual dashboard (Trial / Pro)
  agent-radar ui [--port 7788] [--no-open]   Local browser dashboard (Trial / Pro)
  agent-radar mcp                            Stdio MCP server (budget check free, rest Trial / Pro)
`);
}

function parseCommand(args) {
  const command = args[0] && !args[0].startsWith('-') ? args[0] : 'scan';
  if (!Object.hasOwn(commands, command)) throw new Error('Invalid command');
  const options = { help: { type: 'boolean', short: 'h' } };
  for (const flag of commands[command]) options[flag] = { type: stringFlags.has(flag) ? 'string' : 'boolean' };
  const argsAfterCommand = args[0] === command ? args.slice(1) : args;
  const { values, positionals } = parseArgs({ args: argsAfterCommand, options, strict: true, allowPositionals: true });
  if (values.help || command === 'help') return { command: 'help' };
  const maxPositionals = command === 'activate' || command === 'sync-prices' ? 1 : 0;
  if (positionals.length > maxPositionals || (command === 'activate' && positionals.length !== 1)) throw new Error('Invalid arguments');
  if ('out' in values && !values.out.trim()) throw new Error('Invalid output');
  if ('port' in values && (!/^\d{1,5}$/.test(values.port) || +values.port < 1 || +values.port > 65535)) throw new Error('Invalid port');
  if ('from' in values && !values.from.trim()) throw new Error('Invalid date range');
  if ('to' in values && !values.to.trim()) throw new Error('Invalid date range');
  if (command === 'budget') {
    const parsePos = (raw, name) => {
      if (raw === undefined) return null;
      const n = Number(raw);
      if (!Number.isFinite(n) || n <= 0) throw new Error(`Invalid ${name}`);
      return n;
    };
    const monthlyBudgetUsd = parsePos(values.monthly, 'monthly budget');
    const dailyBudgetUsd = parsePos(values.daily, 'daily budget');
    if (monthlyBudgetUsd === null && dailyBudgetUsd === null) {
      throw Object.assign(new Error('Specify --monthly <USD> and/or --daily <USD> (example: agent-radar budget --monthly 200).'), { userMessage: true });
    }
    const windowDays = values.window === undefined ? 7 : Number(values.window);
    if (!Number.isInteger(windowDays) || windowDays < 1 || windowDays > 31) {
      throw new Error('Invalid window');
    }
    return {
      command,
      values: { ...values, monthlyBudgetUsd, dailyBudgetUsd, windowDays },
      argument: undefined,
      dateRange: null,
    };
  }
  const dateRange = validateDateRange({ from: values.from, to: values.to });
  return { command, values, argument: positionals[0], dateRange };
}

function requirePro() {
  if (needPro()) return true;
  console.error(PRO_UPGRADE_NOTICE);
  process.exitCode = 2;
  return false;
}

function writeReport(outPath, content) {
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  fs.writeFileSync(outPath, content, { encoding: 'utf8', mode: 0o600 });
}

async function main() {
  let parsed;
  try {
    parsed = parseCommand(process.argv.slice(2));
  } catch (err) {
    console.error(err?.userMessage ? err.message : 'Invalid command or arguments. Run agent-radar help.');
    process.exitCode = 2;
    return;
  }

  const { command, values, argument, dateRange } = parsed;
  try {
    switch (command) {
      case 'help':
        showHelp();
        break;
      case 'sync-prices': {
        const res = await syncPricingCatalog(argument);
        const summary = `${res.updatedAt}, revision ${res.revision}, ${res.modelCount} models`;
        console.log(res.unchanged ? `Pricing catalog already current (${summary}).` : `Pricing catalog synced (${summary}).`);
        break;
      }
      case 'status':
        // Diagnostics only. `loadOrInitLicenseState` here would start the
        // 14-day trial for someone who just wanted to confirm the install, and
        // a reader who checks now and evaluates next week finds the trial gone.
        console.log(JSON.stringify(publicLicenseStatus(peekLicenseState()), null, 2));
        break;
      case 'activate':
        await activateBuyoutLicense(argument);
        console.log('Signed Pro license activated.');
        break;
      case 'budget': {
        if (!requirePro()) break;
        const report = await runFullScan({ includeWsl: !values['no-wsl'] });
        assertZeroPii(report);
        const forecast = computeBudgetForecast(report, {
          monthlyBudgetUsd: values.monthlyBudgetUsd,
          dailyBudgetUsd: values.dailyBudgetUsd,
          windowDays: values.windowDays,
          recordedOnly: Boolean(values['recorded-only']),
        });
        assertZeroPii(forecast);
        if (values.json) {
          process.stdout.write(JSON.stringify(forecast, null, 2) + '\n');
        } else {
          console.log(formatBudgetTerminal(forecast));
        }
        break;
      }
      case 'mcp':
        // Never gated at the door. The server decides per tool, because exactly
        // one tool is free forever: gating the whole process meant a free user
        // could not even reach the budget check, which is the habit the free
        // tier exists to build. Refusing the process also looked to a client
        // like a broken server rather than a paid feature.
        await startMcpServer();
        break;
      case 'ui': {
        if (!requirePro()) break;
        const { startUiServer } = await import('../src/ui/server.mjs');
        await startUiServer({ port: Number(values.port ?? 7788), includeWsl: !values['no-wsl'], open: !values['no-open'] });
        break;
      }
      default: {
        // `json` is free inside the 7-day window: an export the user cannot take
        // anywhere made the free tier mute. `html` and `ui` stay behind the gate
        // because the dashboard is the thing worth paying for.
        const freeExport = command === 'json';
        if (command !== 'scan' && !freeExport && !requirePro()) break;
        const effectiveRange = freeExport && !needPro()
          ? clampFreeExportRange(dateRange).range
          : dateRange;
        const report = await runFullScan({ includeWsl: !values['no-wsl'], dateRange: effectiveRange });
        assertZeroPii(report);
        if (command === 'scan') {
          printTerminalSummary(report);
        } else if (command === 'json') {
          const serialized = JSON.stringify(report, null, 2) + '\n';
          if (values.out) {
            writeReport(values.out, serialized);
            console.log('Saved Zero-PII JSON report.');
          } else {
            process.stdout.write(serialized);
          }
          // Say what was cut, in the same breath as what was written: a report
          // that silently covers fewer days than asked for reads as a data bug.
          if (!needPro() && clampFreeExportRange(dateRange).clamped) console.error(freeExportNote(effectiveRange));
        } else if (requirePro()) {
          const { renderHtmlDashboard } = await import('../src/report/html-dashboard.mjs');
          writeReport(values.out ?? 'agent-usage-radar-report.html', renderHtmlDashboard(report));
          console.log('Saved Zero-PII bilingual HTML report.');
        }
        break;
      }
    }
    // After a successful command, so a failed run never shows a sales notice.
    if (!process.exitCode) maybeRemindTrial(command);
  } catch (error) {
    if (command === 'sync-prices' && error?.code === PRICE_FEED_SCHEMA_UNSUPPORTED) {
      console.error(`Price feed uses an unsupported schema. Expected schema ${PRICING_SCHEMA_VERSION}. Using the latest valid local catalog.`);
    } else {
      console.error(errorByCommand[command] ?? 'Command failed.');
    }
    process.exitCode = 1;
  }
}

await main();
