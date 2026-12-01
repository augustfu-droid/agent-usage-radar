/** SQLite owns snapshot consistency. No raw database or WAL copies are created. */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { publicModelId } from '../pricing/catalog.mjs';
import { DatabaseSync } from 'node:sqlite';
export function withSafeSqlite(dbPath, fn, { onWarning, env, nativeProjection, nativeExecutor, onSource = () => {} } = {}) {
  if (!dbPath || !fs.existsSync(dbPath)) return null;
  let db;
  try {
    if (env?.isWsl && nativeProjection) {
      const projected = readWslSqliteProjection(dbPath, env, nativeProjection, nativeExecutor);
      const result = fn(projected.db);
      for (const warning of projected.warnings) onWarning?.(warning, projected.warningCounts[warning] || 1);
      onSource('wsl-native-sqlite');
      return result;
    }
    db = new DatabaseSync(dbPath, { readOnly: true });
    db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=500; BEGIN');
    const result = fn(db); db.exec('COMMIT'); onSource('sqlite-readonly'); return result;
  } catch (err) {
    try { db?.exec('ROLLBACK'); } catch {}
    if (onWarning) { onWarning(['sqlite-native-runtime-unavailable', 'sqlite-native-timeout', 'sqlite-native-projection-limit'].includes(err.message) ? err.message : 'sqlite-source-unreadable'); return null; }
    throw new Error('sqlite-source-unreadable', { cause: err });
  } finally { try { db?.close(); } catch {} }
}
export function tableExists(db, tableName) { return Boolean(db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name=?").get(tableName)); }
export function getTableColumns(db, tableName) {
  if (!/^[a-zA-Z0-9_]+$/.test(tableName)) return new Set();
  return new Set(db.prepare(`PRAGMA table_info("${tableName}")`).all().map(c => c.name));
}
export function* boundedRows(statement, { limit = 100000, onWarning = () => {}, params = [] } = {}) {
  let count = 0;
  for (const row of statement.iterate(...params)) { if (count++ >= limit) { onWarning('sqlite-row-limit'); break; } yield row; }
}


// This bridge accepts only a tiny SELECT projection. It never transfers arbitrary rows,
// prompts, errors, file paths, account names, credentials, or unrecognized model labels.
const ID_COLUMNS = new Set(['id', 'session_id', 'billing_provider']);
const NUMBER_COLUMNS = new Set(['api_call_count', 'input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_write_tokens', 'reasoning_tokens', 'actual_cost_usd']);
const normalizeSql = sql => sql.replace(/\s+/g, ' ').trim();
function projectionSpec(queries) {
  const spec = {};
  for (const [table, sql] of Object.entries(queries)) {
    if (!['sessions', 'session_model_usage'].includes(table)) throw new Error('sqlite-source-unreadable');
    const match = normalizeSql(sql).match(/^SELECT ([a-z_, ]+) FROM ([a-z_]+)$/);
    if (!match || match[2] !== table) throw new Error('sqlite-source-unreadable');
    const columns = match[1].split(',').map(c => c.trim());
    if (columns.some(c => c !== 'model' && !ID_COLUMNS.has(c) && !NUMBER_COLUMNS.has(c))) throw new Error('sqlite-source-unreadable');
    spec[table] = { sql: normalizeSql(sql), columns };
  }
  return spec;
}
const NATIVE_SQLITE_SCRIPT = String.raw`
import sys,json,math,hashlib,os
try:
 import sqlite3
 from pathlib import Path
except Exception:
 print(json.dumps({"error":"sqlite-native-runtime-unavailable"})); sys.exit(0)
def anonymous(v):
 return hashlib.sha256(str(v).encode("utf-8")).hexdigest() if v is not None else None
try:
 sys.stdin.reconfigure(encoding="utf-8")
 sys.stdout.reconfigure(encoding="utf-8")
 request=json.load(sys.stdin)
 source=os.path.realpath(request["dbPath"])
 home=os.path.realpath(request["home"])
 if os.path.commonpath([source,home]) != home: raise ValueError()
 db=sqlite3.connect(Path(source).as_uri()+"?mode=ro",uri=True,timeout=1.0)
 db.row_factory=sqlite3.Row
 if hasattr(db,"setlimit"): db.setlimit(sqlite3.SQLITE_LIMIT_LENGTH,1048576)
 db.execute("PRAGMA query_only=ON")
 db.execute("PRAGMA busy_timeout=1000")
 db.execute("BEGIN")
 models=set(request["models"])
 result={"tables":{},"warnings":[]}
 bytes_used=0
 for table,query in request["queries"].items():
  if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",(table,)).fetchone(): continue
  rows=[]
  for index,row in enumerate(db.execute(query["sql"])):
   if index>=100000:
    result["warnings"].append("sqlite-row-limit"); break
   item={}
   for column in query["columns"]:
    value=row[column]
    if column in ("id","session_id","billing_provider"):
     item[column]=anonymous(value)
    elif column=="model":
     normalized=value.strip().lower() if isinstance(value,str) else "unknown"
     item[column]=normalized if normalized in models else "unknown"
     item["model_identity"]=anonymous(value)
    else:
     valid=isinstance(value,(int,float)) and not isinstance(value,bool) and math.isfinite(value) and 0<=value<=9007199254740991
     if valid and column!="actual_cost_usd": valid=value==int(value)
     item[column]=value if valid else None
     if value is not None and not valid: result["warnings"].append("invalid-numeric-values")
   size=len(json.dumps(item,separators=(",",":")))
   if bytes_used+size>24000000:
    result["warnings"].append("sqlite-row-limit"); break
   bytes_used+=size; rows.append(item)
  result["tables"][table]={"columns":query["columns"],"rows":rows}
 db.execute("COMMIT"); db.close()
 result["warningCounts"]={code:result["warnings"].count(code) for code in set(result["warnings"])}
 result["warnings"]=list(set(result["warnings"]))
 print(json.dumps(result,separators=(",",":"),allow_nan=False))
except Exception:
 print(json.dumps({"error":"sqlite-source-unreadable"}))
`;
function readWslSqliteProjection(dbPath, env, queries, execute = execFileSync) {
  const relative = path.relative(env.homeDir, dbPath);
  if (!env.distro || !env.linuxHome || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('sqlite-source-unreadable');
  const spec = projectionSpec(queries);
  const bundled = JSON.parse(fs.readFileSync(new URL('../pricing/default-prices.json', import.meta.url), 'utf8'));
  const models = [...new Set(Object.values(bundled.llmModels).flatMap(m => [m.id, ...(m.aliases || [])]).map(publicModelId))];
  const args = ['-d', env.distro];
  if (env.wslUser) args.push('--user', env.wslUser);
  args.push('--exec', 'python3', '-c', NATIVE_SQLITE_SCRIPT);
  let stdout;
  try {
    stdout = execute('wsl.exe', args, { input: JSON.stringify({ home: env.linuxHome, dbPath: path.posix.join(env.linuxHome, ...relative.split(path.sep)), queries: spec, models }), encoding: 'utf8', timeout: 30000, maxBuffer: 32 * 1024 * 1024, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  } catch (err) {
    throw new Error(err.code === 'ETIMEDOUT' ? 'sqlite-native-timeout' : err.code === 'ENOBUFS' ? 'sqlite-native-projection-limit' : 'sqlite-native-runtime-unavailable');
  }
  let data;
  try { data = JSON.parse(stdout); } catch { throw new Error('sqlite-source-unreadable'); }
  if (data.error) throw new Error(data.error === 'sqlite-native-runtime-unavailable' ? data.error : 'sqlite-source-unreadable');
  const db = { identityFormat: 'sha256-text', prepare(sql) {
    const normalized = normalizeSql(sql);
    if (normalized === "SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name=?") return { get: name => data.tables[name] ? { ok: 1 } : undefined };
    const tableInfo = normalized.match(/^PRAGMA table_info\("([a-z_]+)"\)$/);
    if (tableInfo) return { all: () => (data.tables[tableInfo[1]]?.columns || []).map(name => ({ name })) };
    const entry = Object.entries(spec).find(([, query]) => query.sql === normalized);
    if (!entry) throw new Error('sqlite-source-unreadable');
    return { *iterate() { yield* data.tables[entry[0]]?.rows || []; } };
  } };
  return { db, warningCounts: data.warningCounts || {}, warnings: (data.warnings || []).filter(code => ['sqlite-row-limit', 'invalid-numeric-values'].includes(code)) };
}
