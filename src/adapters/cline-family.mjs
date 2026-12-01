/**
 * Cline / Roo Code / Roo Chinese / 胜算云 (Shengsuan) / Kilo Code Adapter.
 * Scans VS Code, Cursor, Windsurf, WorkBuddy, CodeBuddy CN, Antigravity, Trae globalStorage
 * for task `ui_messages.json` (`api_req_started` telemetry) plus `~/.cline/data/db/sessions.db`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createToolAccumulator, toDayIso, readJsonBounded, LIMITS } from './_base.mjs';
import { withSafeSqlite, tableExists, boundedRows, getTableColumns } from '../utils/sqlite-safe.mjs';

const EXT_SPECS = [
  { extId: 'saoudrizwan.claude-dev', toolId: 'cline', toolName: 'Cline (VS Code / CLI)' },
  { extId: 'rooveterinaryinc.roo-cline', toolId: 'roo-code', toolName: 'Roo Code' },
  { extId: 'hybridtalentcomputing.roo-cline-chinese', toolId: 'roo-code-cn', toolName: 'Roo Code Chinese' },
  { extId: 'shengsuan-cloud.cline-shengsuan', toolId: 'shengsuan-cline', toolName: '胜算云 Cline (Shengsuan)' },
  { extId: 'shengsuan-cloud.roo-vibecoding', toolId: 'shengsuan-roo', toolName: '胜算云 Roo Vibecoding' },
  { extId: 'kilocode.kilo-code', toolId: 'kilo-code', toolName: 'Kilo Code' },
];

export function scanClineFamily(env) {
  const results = [];

  for (const spec of EXT_SPECS) {
    const acc = createToolAccumulator({
      toolId: spec.toolId,
      toolName: spec.toolName,
      category: 'ide',
      envId: env.envId,
      precision: 'exact_tokens',
    });

    const seenTasks = new Set();
    for (const root of env.configRoots || []) {
      const extDir = path.join(root, spec.extId);
      if (!fs.existsSync(extDir)) continue;
      acc.markInstalled();

      const tasksDir = path.join(extDir, 'tasks');
      if (!fs.existsSync(tasksDir)) continue;

      let taskIds = [];
      try { taskIds = fs.readdirSync(tasksDir); } catch { acc.warn('source-unreadable'); continue; }

      if (taskIds.length > LIMITS.files) acc.warn('file-count-limit');
      for (const tid of taskIds.slice(0, LIMITS.files)) {
        const uiPath = path.join(tasksDir, tid, 'ui_messages.json');
        if (!fs.existsSync(uiPath) || seenTasks.has(uiPath)) continue;
        seenTasks.add(uiPath);

        try {
          const arr = readJsonBounded(uiPath, { onWarning: acc.warn });
          if (!Array.isArray(arr)) continue;
          let taskHasReq = false;
          let fallbackModel = null;

          // Check api_conversation_history or history_item fallback model if available
          const histItemPath = path.join(tasksDir, tid, 'history_item.json');
          if (fs.existsSync(histItemPath)) {
            try {
              const h = readJsonBounded(histItemPath, { onWarning: acc.warn }) || {};
              fallbackModel = h.model || h.modelId || null;
            } catch {}
          }

          let observationIndex = 0;
          for (const msg of arr) {
            if (msg.say !== 'api_req_started' || typeof msg.text !== 'string') continue;
            let meta = null;
            try { meta = JSON.parse(msg.text); } catch { acc.warn('cline-usage-json-malformed'); acc.markSourceIncomplete(`${spec.extId}:${tid}`); }
            if (!meta) continue;
            const tIn = Number(meta.tokensIn || 0);
            const tOut = Number(meta.tokensOut || 0);
            const cr = Number(meta.cacheReads || 0);
            const cw = Number(meta.cacheWrites || 0);
            if (tIn + tOut + cr + cw === 0 && !meta.cost) continue;

            taskHasReq = true;
            acc.addUsage({
              sourceId: `${spec.extId}:${tid}`,
              observationId: msg.ts != null ? String(msg.ts) : `position:${observationIndex++}`,
              model: meta.model || meta.modelId || fallbackModel || meta.apiProtocol || spec.toolId,
              day: toDayIso(msg.ts),
              calls: 1,
              uncachedInput: tIn,
              cacheRead: cr,
              cacheWrite: cw,
              output: tOut,
              usdCost: meta.cost ?? null,
            });
          }
          if (taskHasReq) {
            acc.addUsage({ sourceId: `${spec.extId}:${tid}`, observationId: 'session', model: fallbackModel || spec.toolId, sessions: 1 });
          }
        } catch {
          acc.warn('cline-task-unreadable');
          acc.markSourceIncomplete(`${spec.extId}:${tid}`);
        }
      }
    }

    // Also include ~/.cline/data/db/sessions.db (`schedule_executions`) inside `cline`
    if (spec.toolId === 'cline') {
      const clineDb = path.join(env.homeDir, '.cline', 'data', 'db', 'sessions.db');
      if (fs.existsSync(clineDb)) {
        acc.markInstalled();
        withSafeSqlite(clineDb, (db) => {
          if (tableExists(db, 'schedule_executions')) {
            const cols = getTableColumns(db, 'schedule_executions');
            const idColumn = cols.has('id') ? 'id' : cols.has('execution_id') ? 'execution_id AS id' : 'NULL AS id';
            const rows = boundedRows(db.prepare(`SELECT ${idColumn}, started_at, tokens_used, cost_usd FROM schedule_executions WHERE tokens_used > 0`), { onWarning: acc.warn });
            for (const r of rows) {
              acc.addUsage({
                sourceId: r.id ? `schedule:${r.id}` : undefined,
                model: 'cline-scheduled',
                day: toDayIso(r.started_at),
                calls: 1,
                unsplit: Number(r.tokens_used || 0),
                usdCost: r.cost_usd ?? null,
              });
            }
          }
        }, { onWarning: acc.warn });
      }
    }

    const fin = acc.finalize();
    if (fin.installed) results.push(fin);
  }

  return results;
}
