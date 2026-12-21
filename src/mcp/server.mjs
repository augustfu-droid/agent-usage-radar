/**
 * Zero-dependency stdio MCP interface for local usage reports.
 */
import readline from 'node:readline';
import os from 'node:os';
import { runFullScan } from '../engine/scan-all.mjs';
import { loadOrInitLicenseState, isFreeMcpTool, FREE_MCP_TOOLS } from '../license/trial-and-buyout.mjs';
import { assertZeroPii } from '../utils/sanitize.mjs';

const includeWsl = { type: 'boolean', description: 'Include default WSL accounts (default true).' };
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
    description: 'Compare observed UTC-day usage against a USD threshold and flag gaps in coverage. Free forever.',
    inputSchema: {
      type: 'object',
      properties: { includeWsl, dailyBudgetUsd: { type: 'number', minimum: 0, default: 20 } },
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

function buildPayload(name, args, report) {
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

  const threshold = args.dailyBudgetUsd ?? 20;
  const today = new Date().toISOString().slice(0, 10);
  const daily = report.dailySeries.find((row) => row.day === today);
  const knownUsd = daily?.knownUsd ?? 0;
  const coverageIncomplete = report.summary.sourceCoverageIncomplete
    || report.summary.hasUndatedUsage
    || daily?.hasUnpricedActivity === true;
  return {
    date: today,
    dailyBudgetUsd: threshold,
    todayKnownUsd: knownUsd,
    todayApproxUsd: coverageIncomplete ? null : knownUsd,
    overBudget: knownUsd > threshold ? true : coverageIncomplete ? null : false,
    coverageIncomplete,
    hasActivityToday: Boolean(daily),
    recent7Days: report.dailySeries.slice(-7),
  };
}

function validateArgs(args) {
  return isObject(args)
    && (args.includeWsl === undefined || typeof args.includeWsl === 'boolean')
    && (args.limit === undefined || (Number.isInteger(args.limit) && args.limit >= 0 && args.limit <= 100))
    && (args.dailyBudgetUsd === undefined || (Number.isFinite(args.dailyBudgetUsd) && args.dailyBudgetUsd >= 0));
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
        if (!tools.some((tool) => tool.name === name) || !validateArgs(args)) {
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
