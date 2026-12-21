/**
 * Zero-dependency stdio MCP interface for local usage reports & budget guards.
 */
import readline from 'node:readline';
import os from 'node:os';
import { runFullScan } from '../engine/scan-all.mjs';
import { loadOrInitLicenseState, isFreeMcpTool, FREE_MCP_TOOLS } from '../license/trial-and-buyout.mjs';
import { assertZeroPii } from '../utils/sanitize.mjs';
import { computeBudgetForecast } from '../budget/forecast.mjs';

const includeWsl = { type: 'boolean', description: 'Include default WSL accounts (default true).' };
const recordedOnly = {
  type: 'boolean',
  description: 'Forecast using only direct metered API bills, excluding API-equivalent token estimates (default false).',
};

const tools = [
  {
    name: 'get_ai_usage_summary',
    description: 'Return local, anonymized usage with recorded and estimated amounts and pricing coverage. Requires Pro.',
    inputSchema: { type: 'object', properties: { includeWsl } },
  },
  {
    name: 'get_model_cost_breakdown',
    description: 'Return per-vendor and per-model token usage and known USD/CNY values. Requires Pro.',
    inputSchema: {
      type: 'object',
      properties: { includeWsl, limit: { type: 'integer', minimum: 0, maximum: 100, default: 15 } },
    },
  },
  {
    name: 'check_daily_token_budget',
    description: 'Compare observed UTC-day usage against a daily USD threshold with recorded-vs-estimated breakdown and recommendation. Free forever.',
    inputSchema: {
      type: 'object',
      properties: {
        includeWsl,
        dailyBudgetUsd: { type: 'number', minimum: 0, default: 20 },
        recordedOnly,
      },
    },
  },
  {
    name: 'forecast_monthly_budget',
    description: 'Compute month-to-date AI spend, trailing daily burn rate, projected month-end spend, exact exhaustion date, safe daily cap, and top burning agents/models before an overrun occurs. Requires Pro.',
    inputSchema: {
      type: 'object',
      required: ['monthlyBudgetUsd'],
      properties: {
        includeWsl,
        monthlyBudgetUsd: { type: 'number', exclusiveMinimum: 0, description: 'Monthly USD spending budget (e.g. 200).' },
        dailyBudgetUsd: { type: 'number', exclusiveMinimum: 0, description: 'Optional daily USD budget guard.' },
        windowDays: { type: 'integer', minimum: 1, maximum: 31, default: 7, description: 'Trailing burn-rate window in days (1-31, default 7).' },
        recordedOnly,
      },
    },
  },
];

// The listing tells an agent which tools it may actually use, so a free install
// never sees a tool it will only be refused. `annotations` carries the tier:
// a client that surfaces it can show the upsell without a failed call first.
const advertisedTools = tools.map((tool) => ({
  ...tool,
  annotations: { tier: isFreeMcpTool(tool.name) ? 'community' : 'pro' },
}));

function send(message) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
}

function sendError(id, code, message) {
  send({ id, error: { code, message } });
}

function validId(id) {
  if (id === undefined || id === null || Number.isSafeInteger(id)) return true;
  if (typeof id !== 'string' || !/^[\w-]{1,80}$/.test(id)) return false;
  try {
    return assertZeroPii(id, [os.userInfo().username]);
  } catch {
    return false;
  }
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function buildPayload(name, args, report, now = new Date()) {
  if (name === 'get_ai_usage_summary') {
    return {
      summary: report.summary,
      vendors: report.vendors,
      tools: report.tools.map((tool) => {
        const { models: _models, ...usage } = tool;
        return usage;
      }),
      ledgerStatus: report.ledgerStatus,
      warnings: report.warnings,
    };
  }

  if (name === 'get_model_cost_breakdown') {
    return {
      pricingCatalog: report.pricingCatalog,
      vendors: report.vendors,
      topModels: report.models.slice(0, args.limit ?? 15),
      warnings: report.warnings,
    };
  }

  if (name === 'forecast_monthly_budget') {
    return computeBudgetForecast(report, {
      monthlyBudgetUsd: args.monthlyBudgetUsd,
      dailyBudgetUsd: args.dailyBudgetUsd ?? null,
      windowDays: args.windowDays ?? 7,
      recordedOnly: Boolean(args.recordedOnly),
      now,
    });
  }

  // check_daily_token_budget — backwards-compatible shape + actionable guard fields
  const threshold = args.dailyBudgetUsd ?? 20;
  const today = typeof now === 'string' ? now : new Date(now).toISOString().slice(0, 10);
  const daily = report.dailySeries.find((row) => row.day === today);
  const useRecordedOnly = Boolean(args.recordedOnly);
  const knownUsd = useRecordedOnly ? (daily?.recordedUsd ?? 0) : (daily?.knownUsd ?? 0);
  const coverageIncomplete = report.summary.sourceCoverageIncomplete
    || report.summary.hasUndatedUsage
    || daily?.hasUnpricedActivity === true;
  const remainingDailyUsd = Number((threshold - knownUsd).toFixed(2));
  const dailyUtilizationPct = threshold > 0 ? Number(((knownUsd / threshold) * 100).toFixed(2)) : (knownUsd > 0 ? 100 : 0);

  let recommendation = 'ok';
  if (knownUsd > threshold) {
    recommendation = 'over_budget';
  } else if (dailyUtilizationPct >= 80) {
    recommendation = 'downgrade_model';
  } else if (dailyUtilizationPct >= 60) {
    recommendation = 'caution';
  }

  return {
    date: today,
    dailyBudgetUsd: threshold,
    todayKnownUsd: knownUsd,
    todayRecordedUsd: Number((daily?.recordedUsd ?? 0).toFixed(2)),
    todayEstimatedUsd: Number((daily?.estimatedUsd ?? 0).toFixed(2)),
    todayApproxUsd: coverageIncomplete ? null : knownUsd,
    remainingDailyUsd,
    dailyUtilizationPct,
    overBudget: knownUsd > threshold ? true : coverageIncomplete ? null : false,
    recommendation,
    coverageIncomplete,
    hasActivityToday: Boolean(daily),
    recent7Days: report.dailySeries.slice(-7),
  };
}

export function validateArgs(name, args) {
  if (!isObject(args)) return false;
  if (args.includeWsl !== undefined && typeof args.includeWsl !== 'boolean') return false;
  if (args.recordedOnly !== undefined && typeof args.recordedOnly !== 'boolean') return false;
  if (args.limit !== undefined && (!Number.isInteger(args.limit) || args.limit < 0 || args.limit > 100)) return false;
  if (name === 'check_daily_token_budget' && (args.monthlyBudgetUsd !== undefined || args.windowDays !== undefined)) return false;
  if (args.windowDays !== undefined && (!Number.isInteger(args.windowDays) || args.windowDays < 1 || args.windowDays > 31)) return false;
  if (args.dailyBudgetUsd !== undefined) {
    const min = name === 'forecast_monthly_budget' ? Number.MIN_VALUE : 0;
    if (!Number.isFinite(args.dailyBudgetUsd) || args.dailyBudgetUsd < min) return false;
  }
  if (args.monthlyBudgetUsd !== undefined && (!Number.isFinite(args.monthlyBudgetUsd) || args.monthlyBudgetUsd <= 0)) return false;
  if (name === 'forecast_monthly_budget' && (args.monthlyBudgetUsd === undefined || !Number.isFinite(args.monthlyBudgetUsd) || args.monthlyBudgetUsd <= 0)) {
    return false;
  }
  return true;
}

export async function startMcpServer() {
  const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of input) {
    if (!line.trim()) continue;

    let request;
    try {
      request = JSON.parse(line);
    } catch {
      sendError(null, -32700, 'Invalid JSON');
      continue;
    }

    if (!isObject(request) || request.jsonrpc !== '2.0' || typeof request.method !== 'string' || !validId(request.id)) {
      sendError(null, -32600, 'Invalid request');
      continue;
    }

    const { id, method, params } = request;
    if (id === undefined) continue;

    try {
      if (method === 'initialize') {
        send({
          id,
          result: {
            protocolVersion: '2024-11-05',
            capabilities: { tools: {} },
            serverInfo: { name: 'agent-usage-radar', version: '1.2.11' },
          },
        });
      } else if (method === 'ping') {
        send({ id, result: {} });
      } else if (method === 'tools/list' || method === 'tools/call') {
        // `tools/list` is the handshake: every MCP client calls it on connect,
        // and some reconnect on every launch. Admitting it through the
        // initializer started the 14-day clock for a user who had only added
        // the server to their config, so the probe decides entry here and the
        // initializer is left to a call that actually runs a tool.
        //
        // The listing itself is always answered. A client whose tool list is
        // empty looks broken, and the free budget check is the one thing an
        // agent should be able to call before anyone pays anything.
        if (method === 'tools/list') {
          send({ id, result: { tools: advertisedTools } });
          continue;
        }

        const { name, arguments: args = {} } = isObject(params) ? params : {};
        if (!tools.some((tool) => tool.name === name) || !validateArgs(name, args)) {
          sendError(id, -32602, 'Invalid tool or arguments');
          continue;
        }

        // The free tier does not consult the licence at all. Tying it to
        // `active` was wrong in a way only an expired install shows: a user
        // whose trial ended in March could not run the free budget check in
        // July, because "free" had been implemented as "trial still valid".
        // Pro tools still start the trial on first real use, so a new user
        // reaches the dashboard on the same run that asks for it, and calling
        // the free tool never starts a clock they did not ask to start.
        const proTool = !isFreeMcpTool(name);
        if (proTool && !loadOrInitLicenseState().active) {
          sendError(id, -32001,
            `Pro tool. Free forever: ${FREE_MCP_TOOLS.join(', ')}. An active trial or a signed Pro license also unlocks this one.`);
          continue;
        }

        const report = await runFullScan({ includeWsl: args.includeWsl !== false, persistLedger: false });
        // Re-check after the scan, because a long scan can outlive a trial that
        // was on its last hour. The free tool is exempt for the same reason it
        // was exempt above: it never depended on the licence in the first place.
        if (proTool && !loadOrInitLicenseState().active) {
          sendError(id, -32001, 'Active trial or signed Pro license required');
          continue;
        }
        const payload = buildPayload(name, args, report);
        assertZeroPii(payload);
        send({ id, result: { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] } });
      } else {
        sendError(id, -32601, 'Method not found');
      }
    } catch {
      sendError(id, -32000, 'Request failed');
    }
  }
}
