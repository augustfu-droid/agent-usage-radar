/**
 * ByteDance Dreamina / Jimeng (即梦 AIGC) Adapter.
 * Reads ~/.dreamina_cli/tasks.db (`aigc_task`) in a read-only SQLite transaction.
 *
 * Privacy: only whitelisted scalars are projected in SQL (credit_count, benefit_type,
 * model_version). The prompt-bearing `request` body is never loaded into JS.
 * Credits are the LOGGED `commerce_info.credit_count`; refund/settlement rules are not
 * verified, so they are labelled "logged credits". Only explicitly failed/cancelled
 * statuses are excluded; unknown status values keep their logged credits.
 * Duplicate submit_ids keep the most recently updated row.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createToolAccumulator, toDayIso } from './_base.mjs';
import { withSafeSqlite, tableExists, getTableColumns, boundedRows } from '../utils/sqlite-safe.mjs';

function inferJimengModel(benefitType, genTaskType, modelVersion) {
  const b = String(benefitType || '').toLowerCase();
  const mv = String(modelVersion || '').trim().slice(0, 40);
  if (/seedance_25/i.test(b) || /2\.5/i.test(mv)) return 'seedance-2.5';
  if (/seedance_20/i.test(b) || /2\.0/i.test(mv)) return 'seedance-2.0';
  if (/image_basic_v50/i.test(b) || /5\.0/i.test(mv)) return 'seedream-5.0';
  if (/image_basic_v5/i.test(b)) return `Seedream v5 (${genTaskType})`;
  if (mv) return `Jimeng ${mv} (${genTaskType})`;

  return 'dreamina-other';
}

const FAILED_STATUS = /fail|cancel|error|refund|reject|timeout/i;

export function scanDreamina(env) {
  const dbPath = path.join(env.homeDir, '.dreamina_cli', 'tasks.db');
  const acc = createToolAccumulator({
    toolId: 'dreamina-jimeng',
    toolName: '即梦 Dreamina / Jimeng (AIGC Video & Image)',
    category: 'aigc_multimedia',
    envId: env.envId,
    precision: 'logged_credits',
    creditUnitLabel: '即梦积分 (logged credits)',
  });

  if (!fs.existsSync(dbPath)) return acc.finalize();
  acc.markInstalled();

  withSafeSqlite(dbPath, (db) => {
    if (!tableExists(db, 'aigc_task')) return;
    const cols = getTableColumns(db, 'aigc_task');
    const timeCol = cols.has('update_time') ? 'update_time'
      : cols.has('create_time') ? 'create_time'
        : cols.has('updated_at') ? 'updated_at'
          : cols.has('created_at') ? 'created_at' : null;
    const createdCol = cols.has('create_time') ? 'create_time' : cols.has('created_at') ? 'created_at' : null;
    const idCol = cols.has('submit_id') ? 'submit_id' : null;

    const rows = boundedRows(db.prepare(`
      SELECT ${idCol ? `${idCol} AS sid,` : ''}
             gen_task_type, gen_status,
             CASE WHEN json_valid(commerce_info) THEN json_extract(commerce_info, '$.credit_count') END AS credit_count,
             CASE WHEN json_valid(commerce_info) THEN json_extract(commerce_info, '$.triplets[0].benefit_type') END AS benefit_type,
             CASE WHEN json_valid(request) AND json_valid(json_extract(request, '$.body'))
                  THEN COALESCE(json_extract(json_extract(request, '$.body'), '$.model_version'),
                                json_extract(json_extract(request, '$.body'), '$.ModelVersion')) END AS model_version
             ${createdCol ? `, ${createdCol} AS ts` : ''}
      FROM aigc_task
      ${timeCol ? `ORDER BY ${timeCol} DESC` : ''}
    `), { onWarning: acc.warn });

    const seenSubmitIds = new Set();
    let failedCount = 0;
    let unknownCredits = 0;
    let deduped = 0;

    for (const r of rows) {
      if (r.sid) {
        if (seenSubmitIds.has(r.sid)) { deduped += 1; continue; }
        seenSubmitIds.add(r.sid);
      }

      const statusStr = String(r.gen_status ?? '');
      const failed = FAILED_STATUS.test(statusStr);
      if (failed) failedCount += 1;

      const credit = Number(r.credit_count);
      const hasCredit = typeof r.credit_count === 'number' && Number.isFinite(credit) && credit >= 0;
      if (!hasCredit) unknownCredits += 1;

      acc.addUsage({
        sourceId: r.sid || undefined,
        creditsUnknown: !hasCredit,
        creditsKnown: hasCredit,
        model: inferJimengModel(r.benefit_type, r.gen_task_type, r.model_version),
        day: toDayIso(r.ts),
        tasks: 1,
        calls: 1,
        credits: failed || !hasCredit ? 0 : credit,
      });
    }

    const notes = [];
    if (!createdCol) notes.push('No task creation date; excluded from daily usage and daily budgets');
    if (deduped > 0) notes.push(`${deduped} duplicate submit_id row(s) merged`);
    if (failedCount > 0) notes.push(`${failedCount} failed/cancelled task(s) excluded from credits`);
    if (unknownCredits > 0) notes.push(`${unknownCredits} task(s) without logged credit_count`);
    notes.push('credits = logged commerce_info.credit_count (settlement/refund not verified)');
    acc.markInstalled(notes.join('; '));
  }, { onWarning: acc.warn });

  return acc.finalize();
}
