// 日常任务：按频次落到具体日期。周末、放假不排；每月固定日遇休息顺延到下个工作日
import { isWorkday, dow, addDays, nextWorkday, ymd } from './cal.mjs';
const lastDay = (d) => { const [y, m] = d.split('-').map(Number); return ymd(Date.UTC(y, m, 0, 4)); };
export function occurs(r, d, cal) {
  if (!r.enabled || !isWorkday(d, cal)) return false;
  if (r.freq === 'daily') return true;
  if (r.freq === 'weekly') return (r.days || []).map(Number).includes(dow(d) || 7);
  if (r.freq === 'monthly') { const end = +lastDay(d).slice(8); return (r.days || []).some(n => { for (const base of [d, addDays(d.slice(0, 8) + '01', -1)]) { const e = +lastDay(base).slice(8), t = base.slice(0, 8) + String(Math.min(+n, e)).padStart(2, '0'); if (nextWorkday(t, cal) === d) return true; } return false; }) && end > 0; }
  // 本周内 / 本月内：时间灵活，挂在这周（这个月）第一个工作日，当周（当月）做完就行
  if (r.freq === 'week') { for (let x = addDays(d, -1), i = 0; i < 7 && dow(x) !== 0; x = addDays(x, -1), i++) if (isWorkday(x, cal)) return false; return true; }
  if (r.freq === 'month') { for (let x = addDays(d, -1); x.slice(0, 7) === d.slice(0, 7); x = addDays(x, -1)) if (isWorkday(x, cal)) return false; return true; }
  if (r.freq === 'monthend') { for (let x = addDays(d, 1); x <= lastDay(d); x = addDays(x, 1)) if (isWorkday(x, cal)) return false; return true; }
  return false;
}
export const forDay = (cfg, owner, d) => (cfg.routines || []).filter(r => r.owners.includes(owner) && occurs(r, d, cfg.calendar));
export const hoursOn = (cfg, owner, d) => +forDay(cfg, owner, d).reduce((a, r) => a + (+r.hours || 0), 0).toFixed(2);

export const MOVE = /^改到 (\d{4}-\d{2}-\d{2})(?: (\d{2}:\d{2}))?$/, OFF = '当天取消';
/** 日常记录 → {负责人: {原日期: {事项: {to,time}|null}}} */
export function movesOf(logs) { const m = {}; for (const x of logs) { const [id, from] = String(x.id).split('#'), k = MOVE.exec(x.note || ''); if (!k && x.note !== OFF) continue; ((m[x.owner] ||= {})[from] ||= {})[id] = k ? { to: k[1], time: k[2] || '' } : null; } return m; }
/** 某人某天实际要做的日常：去掉改走、取消的，加上改来的 */
export function withMoves(list, cfg, owner, d) {
  const mv = cfg.moves?.[owner]; if (!mv) return list; const here = mv[d] || {}, out = [];
  for (const r of list) { if (!(r.id in here)) { out.push(r); continue; } const x = here[r.id]; if (x && x.to === d) out.push({ ...r, time: x.time || r.time, moved: d }); }
  for (const [from, o] of Object.entries(mv)) if (from !== d) for (const [id, x] of Object.entries(o)) if (x && x.to === d && !out.some(r => r.id === id)) { const r = (cfg.routines || []).find(r => r.id === id); if (r && r.enabled && r.owners.includes(owner)) out.push({ ...r, time: x.time || r.time, moved: from }); }
  return out;
}
