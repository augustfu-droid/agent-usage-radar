/**
 * Volcengine Ark (火山引擎方舟 Coding Plan / Doubao-Seed-2.1 / Ark CLI) Adapter.
 * Reads ~/.agent-radar/volcengine-calls.jsonl and Host/WSL ~/.arkcli installation state.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createToolAccumulator, streamJsonl } from './_base.mjs';

export async function scanVolcengine(env) {
  const telemetryPath = path.join(env.homeDir, '.agent-radar', 'volcengine-calls.jsonl');
  const arkCliDir = path.join(env.homeDir, '.arkcli');

  const acc = createToolAccumulator({
    toolId: 'volcengine-ark',
    toolName: '火山引擎方舟 (Volcengine Ark / Doubao-Seed)',
    category: 'coding_agent',
    envId: env.envId,
    precision: 'exact_tokens',
  });

  const hasTelemetry = fs.existsSync(telemetryPath);
  const hasArkCli = fs.existsSync(arkCliDir);
  if (!hasTelemetry && !hasArkCli) return acc.finalize();
  acc.markInstalled(hasArkCli ? 'Ark CLI configured' : '');

  if (hasTelemetry) {
    await streamJsonl(telemetryPath, (obj) => {
      const model = obj.resolvedModel || obj.requestedModel || 'doubao-seed-2-1-pro';
      acc.addUsage({
        sourceId: obj.requestId || obj.request_id || obj.id || undefined,
        model,
        day: obj.timestamp,
        sessions: 1,
        calls: 1,
        uncachedInput: Number(obj.uncachedInputTokens || 0),
        cacheRead: Number(obj.cacheReadTokens || 0),
        output: Number(obj.outputTokens || 0),
        reasoning: Number(obj.reasoningTokens || 0),
      }, { onWarning: acc.warn });
    }, { onWarning: acc.warn });
  }

  return acc.finalize();
}
