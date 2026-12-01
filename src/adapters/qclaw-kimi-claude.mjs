/**
 * QClaw / OpenClaw + Moonshot Kimi (CLI & Code) + Anthropic Claude Code Adapters.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createToolAccumulator, streamJsonl, toDayIso, LIMITS, walkSourceFiles } from './_base.mjs';

export async function scanQClawAndOpenClaw(env) {
  const results = [];
  for (const [dirName, toolId, toolName] of [
    ['.qclaw', 'qclaw', 'QClaw Agent'],
    ['.openclaw', 'openclaw', 'OpenClaw Agent'],
  ]) {
    const baseDir = path.join(env.homeDir, dirName);
    const acc = createToolAccumulator({
      toolId,
      toolName,
      category: 'coding_agent',
      envId: env.envId,
      precision: 'exact_tokens',
    });
    if (!fs.existsSync(baseDir)) continue;
    acc.markInstalled();

    const files = walkSourceFiles(path.join(baseDir, 'agents'), (n) => n.endsWith('.jsonl'), acc.warn);
    for (const f of files) {
      let hasCalls = false;
      let lastModel = 'modelroute';
      let lastDay = null;
      await streamJsonl(f, (obj) => {
        const u = obj.message?.usage || obj.usage;
        if (!u) return;
        const inp = Number(u.input || u.input_tokens || 0);
        const out = Number(u.output || u.output_tokens || 0);
        const cr = Number(u.cacheRead || u.cache_read_input_tokens || 0);
        const cw = Number(u.cacheWrite || u.cache_creation_input_tokens || 0);
        if (inp + out + cr + cw === 0) return;

        hasCalls = true;
        lastModel = obj.message?.model || obj.model || 'modelroute';
        lastDay = obj.timestamp || obj.createdAt || lastDay;
        const directCost = typeof u.cost === 'number' ? u.cost : u.cost?.total ?? null;
        acc.addUsage({
          sourceId: obj.message?.id || obj.id || undefined,
          model: lastModel,
          day: toDayIso(lastDay),
          calls: 1,
          uncachedInput: inp,
          cacheRead: cr,
          cacheWrite: cw,
          output: out,
          usdCost: directCost,
        });
      }, { onWarning: acc.warn });
      if (hasCalls) acc.addUsage({ model: lastModel, day: toDayIso(lastDay), sessions: 1 });
    }
    const fin = acc.finalize();
    if (fin.installed) results.push(fin);
  }
  return results;
}

export async function scanKimi(env) {
  const kimiDir = path.join(env.homeDir, '.kimi');
  const kimiCodeDir = path.join(env.homeDir, '.kimi-code');
  const acc = createToolAccumulator({
    toolId: 'kimi',
    toolName: 'Moonshot Kimi CLI & Kimi Code',
    category: 'coding_agent',
    envId: env.envId,
    precision: 'exact_tokens',
  });

  const hasExt = (env.configRoots || []).some((r) => fs.existsSync(path.join(r, 'moonshot-ai.kimi-code')));
  if (!fs.existsSync(kimiDir) && !fs.existsSync(kimiCodeDir) && !hasExt) {
    return acc.finalize();
  }
  acc.markInstalled();

  // Default configured model from config.toml if present
  let defaultModel = 'unknown';
  try {
    const cfg = path.join(kimiDir, 'config.toml');
    if (fs.existsSync(cfg) && fs.statSync(cfg).size <= LIMITS.lineBytes) {
      const m = fs.readFileSync(cfg, 'utf8').match(/default_model\s*=\s*["']([^"']+)["']/);
      if (m?.[1]) defaultModel = m[1];
    }
  } catch {}

  const wireFiles = walkSourceFiles(path.join(kimiDir, 'sessions'), (n) => n === 'wire.jsonl', acc.warn);
  for (const wf of wireFiles) {
    let sessCalls = 0;
    let lastDay = null;
    await streamJsonl(wf, (obj) => {
      if (obj.timestamp) lastDay = obj.timestamp;
      if (obj.message?.type === 'StatusUpdate' && obj.message?.payload?.token_usage) {
        const tu = obj.message.payload.token_usage;
        sessCalls += 1;
        acc.addUsage({
          model: defaultModel,
          day: toDayIso(obj.timestamp || obj.created_at),
          calls: 1,
          uncachedInput: Number(tu.input_other || 0),
          cacheRead: Number(tu.input_cache_read || 0),
          cacheWrite: Number(tu.input_cache_creation || 0),
          output: Number(tu.output || 0),
        });
      }
    }, { onWarning: acc.warn });
    if (sessCalls > 0) acc.addUsage({ model: defaultModel, day: toDayIso(lastDay), sessions: 1 });
  }

  return acc.finalize();
}

export async function scanClaudeCode(env) {
  const claudeDir = path.join(env.homeDir, '.claude');
  const acc = createToolAccumulator({
    toolId: 'claude-code',
    toolName: 'Anthropic Claude Code',
    category: 'coding_agent',
    envId: env.envId,
    precision: 'exact_tokens',
  });

  if (!fs.existsSync(claudeDir)) return acc.finalize();
  acc.markInstalled();

  const files = walkSourceFiles(path.join(claudeDir, 'projects'), (n) => n.endsWith('.jsonl'), acc.warn);
  for (const f of files) {
    // Deduplicate streaming updates by message.id + requestId (last observation, including downward corrections)
    const msgMap = new Map();
    let sessionId = null;
    await streamJsonl(f, (obj) => {
      sessionId = obj.sessionId || sessionId;
      const u = obj.message?.usage;
      const model = obj.message?.model;
      if (!u || !model || model === '<synthetic>') return;
      const inp = Number(u.input_tokens || 0);
      const out = Number(u.output_tokens || 0);
      const cr = Number(u.cache_read_input_tokens || 0);
      const cw = Number(u.cache_creation_input_tokens || 0);
      if (inp + out + cr + cw === 0) return;

      const idPart = obj.message?.id || obj.uuid || '';
      const dedupKey = idPart ? `${idPart}|${obj.requestId || ''}` : '';
      if (true) { // Last observation of a stable message identity includes downward corrections.
        msgMap.set(dedupKey || `noid-${msgMap.size}`, {
          model,
          day: toDayIso(obj.timestamp),
          inp,
          out,
          cr,
          cw,
          cost: obj.costUSD ?? null,
          sourceId: dedupKey || undefined,
        });
      }
    }, { onWarning: acc.warn });

    if (msgMap.size > 0) {
      let lastModel = 'claude-sonnet-5-5';
      let lastDay = null;
      for (const m of msgMap.values()) {
        lastModel = m.model;
        if (m.day) lastDay = m.day;
        acc.addUsage({
          sourceId: m.sourceId,
          model: m.model,
          day: m.day,
          calls: 1,
          uncachedInput: m.inp,
          cacheRead: m.cr,
          cacheWrite: m.cw,
          output: m.out,
          usdCost: m.cost,
        });
      }
      acc.addUsage({ sourceId: sessionId ? `session:${sessionId}` : undefined, model: lastModel, day: lastDay, sessions: 1 });
    }
  }

  return acc.finalize();
}
