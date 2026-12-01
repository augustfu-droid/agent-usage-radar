/**
 * Google Antigravity IDE / Agent Adapter.
 * Reads ~/.gemini/antigravity/brain/<convId>/.system_generated/logs/transcript.jsonl
 * Field math: input_tokens, cache_read_tokens, output_tokens are disjoint.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createToolAccumulator, streamJsonl, LIMITS } from './_base.mjs';

export async function scanAntigravity(env) {
  const brainDir = path.join(env.homeDir, '.gemini', 'antigravity', 'brain');
  const acc = createToolAccumulator({
    toolId: 'antigravity',
    toolName: 'Google Antigravity (AGY)',
    category: 'coding_agent',
    envId: env.envId,
    precision: 'exact_tokens',
  });

  if (!fs.existsSync(brainDir)) return acc.finalize();
  acc.markInstalled();

  let entries = [];
  try {
    entries = fs.readdirSync(brainDir);
  } catch {
    acc.warn('source-unreadable');
    return acc.finalize();
  }

  if (entries.length > LIMITS.files) acc.warn('file-count-limit');
  for (const convId of entries.slice(0, LIMITS.files)) {
    const logPath = path.join(brainDir, convId, '.system_generated', 'logs', 'transcript.jsonl');
    if (!fs.existsSync(logPath)) continue;

    let convModel = null;
    let convCalls = 0;
    let convLastDay = null;

    await streamJsonl(logPath, (obj) => {
      const hasTokens =
        obj.input_tokens !== undefined ||
        obj.cache_read_tokens !== undefined ||
        obj.output_tokens !== undefined;
      if (!hasTokens) return;

      const model = obj.model || obj.model_name || 'gemini-unknown';
      convModel = model;
      convCalls += 1;
      const day = obj.created_at || obj.timestamp || null;
      if (day) convLastDay = day;

      acc.addUsage({
        sourceId: (obj.id || obj.request_id) ? `${convId}:${obj.id || obj.request_id}` : undefined,
        model,
        day,
        calls: 1,
        uncachedInput: Number(obj.input_tokens || 0),
        cacheRead: Number(obj.cache_read_tokens || 0),
        output: Number(obj.output_tokens || 0),
      }, { onWarning: acc.warn });
    }, { onWarning: acc.warn });

    if (convCalls > 0) {
      acc.addUsage({ sourceId: `session:${convId}`, model: convModel || 'gemini-unknown', day: convLastDay, sessions: 1 });
    }
  }

  return acc.finalize();
}
