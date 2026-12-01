/**
 * Tencent WorkBuddy & CodeBuddy / CodeBuddy CN Adapter.
 * Reads activity from ~/.workbuddy/workbuddy.db (`sessions`) and usage-log.json.
 * Detects WorkBuddy / CodeBuddy desktop folders under Windows APPDATA or
 * macOS Library/Application Support; directory presence supplies no usage.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createToolAccumulator, toDayIso, readJsonBounded } from './_base.mjs';
import { withSafeSqlite, tableExists, boundedRows } from '../utils/sqlite-safe.mjs';

export function scanWorkBuddy(env) {
  const wbDir = path.join(env.homeDir, '.workbuddy');
  const dbPath = path.join(wbDir, 'workbuddy.db');
  const usageLogPath = path.join(wbDir, 'usage-log.json');

  const acc = createToolAccumulator({
    toolId: 'workbuddy',
    toolName: 'Tencent WorkBuddy & CodeBuddy',
    category: 'coding_agent',
    envId: env.envId,
    precision: 'activity_only',
    creditUnitLabel: '',
    notes: 'Credit fields are unverified; activity only, credits and monetary cost unknown',
  });

  const hasAppDir = Boolean(env.appData && ['WorkBuddy', 'CodeBuddy CN', 'CodeBuddy']
    .some(name => fs.existsSync(path.join(env.appData, name))));
  if (!fs.existsSync(wbDir) && !hasAppDir) return acc.finalize();
  acc.markInstalled();

  if (fs.existsSync(dbPath)) {
    withSafeSqlite(dbPath, (db) => {
      if (tableExists(db, 'sessions')) {
        const sRows = boundedRows(db.prepare('SELECT id, model, created_at, updated_at FROM sessions'), { onWarning: acc.warn });
        for (const s of sRows) {
          const model = s.model || 'workbuddy-default';
          acc.addUsage({ sourceId: s.id, model, day: toDayIso(s.updated_at || s.created_at), sessions: 1 });
        }
      }

    }, { onWarning: acc.warn });
  }

  if (fs.existsSync(usageLogPath)) {
    try {
      const ul = readJsonBounded(usageLogPath, { onWarning: acc.warn }) || {};
      const activeDays = Array.isArray(ul.activeDays) ? ul.activeDays.length : 0;
      const skillCount = ul.skills ? Object.keys(ul.skills).length : 0;
      const mcpCount = ul.mcps ? Object.keys(ul.mcps).length : 0;
      acc.markInstalled(`${activeDays} active days, ${skillCount} skills, ${mcpCount} MCPs`);
    } catch { acc.warn('workbuddy-activity-unreadable'); }
  }

  return acc.finalize();
}
