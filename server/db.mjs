import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { defaultConfig, defaultMembers, officialHolidays } from './defaults.mjs'; import { expandCalendar } from './engine/cal.mjs';
const OFFICIAL = officialHolidays();
export const uid = (p = '') => p + Date.now().toString(36) + crypto.randomBytes(4).toString('hex');
const COLL = ['tasks', 'events', 'outbox', 'raw', 'candidates', 'members', 'sessions', 'codes', 'runs', 'conflicts', 'risks', 'connections', 'providers', 'daily'];
const merge = (a, b) => { if (b === undefined) return a; if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) || Array.isArray(b)) return b;
  const o = { ...a }; for (const k of Object.keys(b)) o[k] = merge(a[k], b[k]); return o; };

export function openDb(dir = process.env.BF_DATA || path.join(os.homedir(), '.brand-flow')) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); try { fs.chmodSync(dir, 0o700); } catch {}
  const file = path.join(dir, 'hub.db'); const sql = new DatabaseSync(file); try { fs.chmodSync(file, 0o600); } catch {}
  sql.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT);');
  for (const c of COLL) sql.exec(`CREATE TABLE IF NOT EXISTS ${c}(id TEXT PRIMARY KEY, ts INTEGER, doc TEXT); CREATE INDEX IF NOT EXISTS i_${c} ON ${c}(ts);`);
  const db = { dir, sql, rev: Date.now(), srev: 1 }, SYNCED = new Set(['tasks', 'events', 'members', 'daily']);
  for (const c of COLL) {
    const get = sql.prepare(`SELECT doc FROM ${c} WHERE id=?`), put = sql.prepare(`INSERT INTO ${c}(id,ts,doc) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET doc=excluded.doc`);
    const all = sql.prepare(`SELECT doc FROM ${c} ORDER BY ts, rowid`), del = sql.prepare(`DELETE FROM ${c} WHERE id=?`), recent = sql.prepare(`SELECT doc FROM ${c} ORDER BY ts DESC, rowid DESC LIMIT ?`);
    db[c] = { get: (id) => { const r = get.get(String(id)); return r ? JSON.parse(r.doc) : null; },
      put: (o) => { put.run(o.id, o.ts ?? Date.now(), JSON.stringify(o)); if (c !== 'sessions') db.rev++; if (SYNCED.has(c)) db.srev++; return o; },
      all: () => all.all().map(r => JSON.parse(r.doc)), recent: (n) => recent.all(n).map(r => JSON.parse(r.doc)), del: (id) => { del.run(String(id)); db.rev++; } };
  }
  const kg = sql.prepare('SELECT v FROM kv WHERE k=?'), ks = sql.prepare('INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v');
  db.kv = { get: (k, d = null) => { const r = kg.get(k); return r ? JSON.parse(r.v) : d; }, set: (k, v) => ks.run(k, JSON.stringify(v)) };
  db.cfgVer = 1; let cfgC = null, cfgCV = 0; const kset = db.kv.set; db.kv.set = (k, v) => { if (k === 'config') db.cfgVer++; return kset(k, v); };
  /** 只读用：同一版本配置共用一份，不要修改返回值 */
  db.configRO = () => { if (cfgCV !== db.cfgVer || !cfgC) { cfgC = db.config0(); cfgCV = db.cfgVer; } return cfgC; };
  db.config = () => structuredClone(db.configRO());
  db.config0 = () => { const raw = db.kv.get('config', {}), c = merge(defaultConfig(), raw), k = raw.calendar || {}; c.calendar = expandCalendar({ ...c.calendar, ...(k.ranges ? { holidays: [], makeup: [] } : { holidays: (k.holidays || []).filter(d => !OFFICIAL[d.slice(0, 4)]), makeup: (k.makeup || []).filter(d => !OFFICIAL[d.slice(0, 4)]) }) }, OFFICIAL); return c; };
  db.setConfig = (c) => { db.kv.set('config', c); db.rev++; db.srev++; };
  db.tx = (fn) => { if (db._in) return fn(); db._in = true; sql.exec('BEGIN IMMEDIATE'); try { const r = fn(); sql.exec('COMMIT'); return r; } catch (e) { sql.exec('ROLLBACK'); throw e; } finally { db._in = false; } };
  if (!db.kv.get('init')) db.tx(() => { defaultMembers().forEach((m, i) => db.members.put({ ...m, ts: i })); db.kv.set('init', true); });
  return db;
}
