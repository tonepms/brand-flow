// 个人档案：校验、上下班时间、请假；给排期提供「某人某天能干多少小时」
import { isWorkday, validYmd, diffDays } from './engine/cal.mjs'; import { forDay, withMoves } from './engine/routine.mjs';
import { rulesOf } from './engine/rules.mjs';
const HM = /^([01]\d|2[0-3]):[0-5]\d$/, s = (v, n) => String(v ?? '').trim().slice(0, n);
export const DEF_WORK = { days: null, start: '10:00', end: '18:30', lunchStart: '12:00', lunchEnd: '13:30' }; const OLD = ['09:30', '18:30', '12:00', '13:30'].join();
const K4 = ['start', 'end', 'lunchStart', 'lunchEnd'];
export function checkWork(x, strict) { const w = { ...DEF_WORK }; for (const k of K4) if (x?.[k] !== undefined) { if (HM.test(x[k])) w[k] = x[k]; else if (strict) throw new Error('上下班时间格式应为 HH:MM'); } if (!(w.start < w.end && w.lunchStart <= w.lunchEnd && w.start <= w.lunchStart && w.lunchEnd <= w.end)) { if (strict) throw new Error('上下班和午休时间先后不对'); return { ...DEF_WORK }; } return w; }
export const mins = (t) => +t.slice(0, 2) * 60 + +t.slice(3, 5);
export function sanitizeProfile(b = {}, strict = false) {
  const bad = (m) => { if (strict) throw new Error(m); }, av = {}; for (const k of ['bg', 'skin', 'hair', 'hairColor', 'eyes', 'mouth', 'glasses', 'outfit', 'extra']) if (Number.isInteger(b.avatar?.[k]) && b.avatar[k] >= 0 && b.avatar[k] < 20) av[k] = b.avatar[k];
  let joined = s(b.joined, 10); if (joined && !validYmd(joined)) { bad('入职日期格式不正确'); joined = ''; }
  let work; if (b.work) { try { work = checkWork(b.work, strict); } catch (e) { bad(e.message); } work.days = Array.isArray(b.work.days) && b.work.days.length ? [...new Set(b.work.days.map(Number))].filter(n => n >= 0 && n <= 6).sort() : null; if (!work.days && K4.map(k => work[k]).join() === OLD) work = undefined; }   // 旧版默认值不算个人设置
  const leave = (Array.isArray(b.leave) ? b.leave : []).slice(0, 60).map(l => ({ start: s(l.start, 10), end: s(l.end, 10), part: ['am', 'pm'].includes(l.part) ? l.part : 'all' })).filter(l => { const ok = validYmd(l.start) && validYmd(l.end) && l.start <= l.end && diffDays(l.start, l.end) <= 120; if (!ok) bad('请假起止日期不正确'); return ok; }).sort((p, q) => p.start < q.start ? -1 : 1);
  return { title: s(b.title, 30), bio: s(b.bio, 200), joined, skills: (Array.isArray(b.skills) ? b.skills : []).map(v => s(v, 16)).filter(Boolean).slice(0, 12), avatar: av, ...(work ? { work } : {}), leave };
}
const workOf = (p, cfg, owner) => ({ ...DEF_WORK, ...(cfg?.rules ? rulesOf(cfg, owner).work || {} : {}), ...(p?.work || {}) });
export const leaveOn = (p, d) => (p?.leave || []).filter(l => l.start <= d && d <= l.end).map(l => l.part);
export function calOf(cal, p) { const w = workOf(p); return w.days ? { ...cal, weekdays: w.days } : cal; }
/** 当天上班时段（分钟），已扣休息日和请假 */
export function segsOn(cfg, owner, d) {
  const p = cfg.people?.[owner], w = workOf(p, cfg, owner); if (!isWorkday(d, calOf(cfg.calendar, p))) return []; const lv = leaveOn(p, d); if (lv.includes('all') || lv.includes('am') && lv.includes('pm')) return [];
  const am = [mins(w.start), mins(w.lunchStart)], pm = [mins(w.lunchEnd), mins(w.end)]; return [lv.includes('am') ? null : am, lv.includes('pm') ? null : pm].filter(x => x && x[1] > x[0]);
}
const net = (a) => a.reduce((t, [x, y]) => t + y - x, 0);
export const routinesOn = (cfg, owner, d) => segsOn(cfg, owner, d).length ? withMoves(forDay({ ...cfg, calendar: calOf(cfg.calendar, cfg.people?.[owner]) }, owner, d), cfg, owner, d) : [];
/** 会议占用小时：只算上班时段内的，重叠合并 */
export function busyOn(cfg, owner, d) { const sg = segsOn(cfg, owner, d), l = (cfg.busy?.[owner]?.[d] || []).filter(b => !b[3]).map(b => [b[0], b[1]]).sort((a, b) => a[0] - b[0]); let t = 0; for (const [x, y] of sg) { let cur = x; for (const [a, b] of l) { const p = Math.max(cur, a), q = Math.min(y, b); if (q > p) { t += q - p; cur = q; } } } return t / 60; }
const isMeet = (r) => /会/.test(r.title);
export function dayLoad(cfg, owner, d) { const sg = segsOn(cfg, owner, d), tw = workOf(null, cfg, owner), ref = mins(tw.lunchStart) - mins(tw.start) + mins(tw.end) - mins(tw.lunchEnd), base = sg.length ? rulesOf(cfg, owner).hoursPerDay * Math.min(1, net(sg) / Math.max(60, ref)) : 0, rs = routinesOn(cfg, owner, d).filter(r => !r.parallel),   /* 可同时进行的日常不占工时 */ sum = (l) => l.reduce((a, r) => a + (+r.hours || 0), 0), meetR = sum(rs.filter(isMeet)), rest = sum(rs.filter(r => !isMeet(r))), busy = busyOn(cfg, owner, d); return { base: +base.toFixed(2), routine: +(rest + meetR).toFixed(2), busy: +busy.toFixed(2), used: +(rest + Math.max(meetR, busy)).toFixed(2) }; }   // 日历里的会和日常里的会多半是同一场，取大不累加
export const capOn = (cfg, owner, d) => { const x = dayLoad(cfg, owner, d); return x.base <= 0 ? 0 : Math.max(Math.min(0.5, x.base), x.base - x.used); };
