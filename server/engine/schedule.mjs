// 排期：每人每天可排 hoursPerDay 小时。P0 插最前；P1 按截止日倒排；P2 先来后到补空档；P3 只进每周固定半天
import { isWorkday, nextWorkday, addDays, dow, addWorkdays } from './cal.mjs';
import { capOn, segsOn, dayLoad } from '../people.mjs'; import { SCHEDULABLE } from '../defaults.mjs'; import { rulesOf } from './rules.mjs';
const EPS = 0.01, HORIZON = 120;
export const remaining = (t) => Math.max(0.25, (t.hours || 1) * (1 - Math.min(100, t.progress || 0) / 100));
/** 没写日期时的参考交付日：按参考工时折成工作日，从今天往后数 */
export const refDue = (t, cfg, today) => { const n = Math.max(1, Math.ceil((+t.hours || 4) / Math.max(1, rulesOf(cfg, t.owner).hoursPerDay))); let d = t.startOn && t.startOn > today ? t.startOn : today; if (t.priority === 'P0') return nextWorkday(d, cfg.calendar); d = nextWorkday(d, cfg.calendar); return addWorkdays(d, n, cfg.calendar); };
/** 工时只作参考：按每人每天的可用工时（扣掉日常）往后排，今天排满就顺延到明天、后天；不改交付日。
 *  本人同时定了计划开始日和交付日的，按定的区间平均摊开（比如 12 小时拆到两周） */
function planRef(tasks, cfg, today) {
  const byTask = {}, load = {}, days = []; for (let d = today; days.length < 30; d = addDays(d, 1)) if (isWorkday(d, cfg.calendar)) days.push(d);
  const owners = {}; for (const t of tasks) if (SCHEDULABLE.has(t.status) && t.owner && !t.paused && !t.hidden) (owners[t.owner] ||= []).push(t);
  const lv = { P0: 0, P1: 1, P2: 2, P3: 3 }, due = (t) => t.due || t.requestedDue || '';
  for (const [owner, list] of Object.entries(owners)) {
    const L = (load[owner] = {}), used = {}, rc = {}, on = (d) => segsOn(cfg, owner, d).length > 0, cap = (d) => (rc[d] ??= (() => { const x = dayLoad(cfg, owner, d); return x.base <= 0 ? 0 : Math.max(x.base - x.used, x.base * 0.5); })()),   /* 日常时间灵活：扣掉日常后至少留一半给任务 */ put = (t, d, h) => { if (h < 0.01) return; const b = (byTask[t.id] ||= { blocks: [] }); const x = b.blocks.find(y => y.date === d); if (x) x.hours = +(x.hours + h).toFixed(2); else b.blocks.push({ date: d, hours: +h.toFixed(2) }); used[d] = (used[d] || 0) + h; };
    const startOf = (t) => t.startOn && t.startOn >= today ? t.startOn : today, span = (t) => !!(t.startOn && t.startOn >= today && due(t) && due(t) > t.startOn);
    // 先放本人定了区间的（固定），再按 P0 → 已过期 → 交付日早 → 级别高 → 先来后到 往空档里排
    for (const t of list.filter(t => t.parallel && !span(t))) { const s0 = startOf(t), dd = due(t) && due(t) >= s0 ? due(t) : s0, ds = []; for (let d = s0, i = 0; d <= dd && i < 400; d = addDays(d, 1), i++) if (on(d)) ds.push(d); if (!ds.length) ds.push(dd); const b = (byTask[t.id] = { blocks: [] }), h = remaining(t) / ds.length; for (const d of ds) b.blocks.push({ date: d, hours: +h.toFixed(2), parallel: true }); }
    for (const t of list.filter(span)) { const ds = []; for (let d = startOf(t), i = 0; d <= due(t) && i < 400; d = addDays(d, 1), i++) if (on(d)) ds.push(d); if (!ds.length) ds.push(due(t)); const need = remaining(t); for (const d of ds) { if (t.parallel) { (byTask[t.id] ||= { blocks: [] }).blocks.push({ date: d, hours: +(need / ds.length).toFixed(2), parallel: true }); } else put(t, d, need / ds.length); } }
    const rest = list.filter(t => !span(t) && !t.parallel).sort((a, b) => (a.priority === 'P0' ? 0 : 1) - (b.priority === 'P0' ? 0 : 1) || ((due(a) && due(a) < today) ? 0 : 1) - ((due(b) && due(b) < today) ? 0 : 1) || (due(a) || '9999').localeCompare(due(b) || '9999') || (lv[a.priority] ?? 2) - (lv[b.priority] ?? 2) || (a.queueTs ?? a.ts ?? 0) - (b.queueTs ?? b.ts ?? 0));
    // 交付日还远的不提前占今天：从交付日往前倒推所需天数（再留 1 天余量）开始排
    const hpd = Math.max(1, rulesOf(cfg, owner).hoursPerDay), back = (d0, k) => { let x = d0; for (let i = 0; i < 120 && k > 0; i++) { x = addDays(x, -1); if (on(x)) k--; } return x; }, early = (t) => { const s0 = startOf(t), dd = due(t); if (t.startOn && t.startOn >= today || !dd || dd <= s0 || t.status === '进行中' && (t.progress || 0) > 0) return s0; const e = back(dd, Math.ceil(remaining(t) / hpd)); return e > s0 ? e : s0; };
    for (const t of rest) { let need = remaining(t), d = early(t), last = d; for (let i = 0; need > EPS && i < 400; i++, d = addDays(d, 1)) { if (!on(d)) continue; last = d; const free = cap(d) - (used[d] || 0); if (free <= EPS) continue; const h = Math.min(need, free); put(t, d, h); need -= h; } if (need > EPS) put(t, last, need); }
    for (const t of list) { const b = byTask[t.id]; if (!b) continue; b.blocks.sort((x, y) => x.date < y.date ? -1 : 1); b.start = b.blocks[0]?.date; b.finish = b.blocks.at(-1)?.date; b.unplaced = 0; b.late = !!(due(t) && b.finish > due(t)); for (const x of b.blocks) if (!x.parallel) L[x.date] = +((L[x.date] || 0) + x.hours).toFixed(2); }
  }
  return { byTask, load, days };
}
/** tasks → {byTask:{id:{start,finish,blocks}}, load:{owner:{date:hours}}}；纯函数 */
export function plan(tasks, cfg, today) {
  // 各部门可以不同：工时只作参考的部门按参考摆开，其余按工时排；每人只在自己那一套里排，互不影响
  const isRef = (t) => !!rulesOf(cfg, t.owner).hoursRef, refL = tasks.filter(isRef);
  if (refL.length === tasks.length) return planRef(tasks, cfg, today);
  const out = planHours(tasks.filter(t => !isRef(t)), cfg, today); if (!refL.length) return out; const r = planRef(refL, cfg, today); return { ...out, byTask: { ...out.byTask, ...r.byTask }, load: { ...out.load, ...r.load } };
}
function planHours(tasks, cfg, today) {
  const cal = cfg.calendar, byTask = {}, load = {}, rc = {};
  // 日常任务先占掉当天工时；再多也留半小时，避免完全排不了
  const capOf = (owner, d) => (rc[owner + d] ??= capOn(cfg, owner, d));
  const days = []; for (let d = today; days.length < HORIZON; d = addDays(d, 1)) if (isWorkday(d, cal)) days.push(d);
  const owners = {}; for (const t of tasks) if (SCHEDULABLE.has(t.status) && t.owner && !t.paused && !t.hidden) (owners[t.owner] ||= []).push(t);
  for (const [owner, list] of Object.entries(owners)) {
    const R = rulesOf(cfg, owner), used = {}, p3 = {}, L = (load[owner] = {}), days = []; for (let d = today, i = 0; days.length < HORIZON && i < 400; d = addDays(d, 1), i++) if (segsOn(cfg, owner, d).length) days.push(d);
    const free = (d, p) => { if (p === 'P3') return dow(d) === R.p3Weekday ? Math.min(R.p3Hours - (p3[d] || 0), capOf(owner, d) - (used[d] || 0)) : 0;
      const reserve = p === 'P2' && dow(d) === R.p3Weekday ? R.p3Hours - (p3[d] || 0) : 0; return capOf(owner, d) - (used[d] || 0) - reserve; };
    const take = (t, d, h) => { used[d] = (used[d] || 0) + h; if (t.priority === 'P3') p3[d] = (p3[d] || 0) + h; (byTask[t.id] ||= { blocks: [] }).blocks.push({ date: d, hours: +h.toFixed(2) }); };
    const fwd = (t, need, from = today, until = null) => { for (const d of days) { if (need < EPS) break; if (d < from) continue; if (until && d > until) break; const h = Math.min(need, free(d, t.priority)); if (h > EPS) { take(t, d, h); need -= h; } } return need; };
    const back = (t, need, due) => { for (let i = days.length - 1; i >= 0 && need > EPS; i--) { if (days[i] > due) continue; const h = Math.min(need, free(days[i], 'P1')); if (h > EPS) { take(t, days[i], h); need -= h; } } return need; };
    const by = (p) => list.filter(t => t.priority === p), fifo = (a, b) => (a.queueTs ?? a.ts) - (b.queueTs ?? b.ts) || (a.id < b.id ? -1 : 1);
    // 手动指定了计划开始日：同级里先占位，从那天起往后排；不会抢更高级别的时间
    const pin = (t) => t.startOn && t.startOn >= today ? t.startOn : '', pins = (p) => by(p).filter(pin).sort((a, b) => pin(a).localeCompare(pin(b)) || fifo(a, b)).forEach(t => fwd(t, remaining(t), pin(t))), rest = (p) => by(p).filter(t => !pin(t));
    pins('P0'); rest('P0').sort(fifo).forEach(t => fwd(t, remaining(t)));
    pins('P1');
    const due = (t) => t.due || t.requestedDue;
    const p1 = rest('P1').sort((a, b) => (due(a) || '9999').localeCompare(due(b) || '9999') || fifo(a, b)), dated = p1.filter(t => due(t) && due(t) >= today);
    // 试倒排（截止晚的先占位）；放不下就整体改为按截止日先后正排，保证尽量多的任务按期
    const snap = () => JSON.stringify([used, p3]), s0 = snap(); let ok = true;
    for (const t of [...dated].reverse()) if (back(t, remaining(t), due(t)) > EPS) { ok = false; break; }
    if (!ok) { for (const t of dated) delete byTask[t.id]; const [u, q] = JSON.parse(s0); for (const k in used) delete used[k]; Object.assign(used, u); for (const k in p3) delete p3[k]; Object.assign(p3, q); for (const t of dated) fwd(t, remaining(t)); }
    p1.filter(t => !dated.includes(t)).forEach(t => fwd(t, remaining(t)));
    pins('P2'); rest('P2').sort(fifo).forEach(t => fwd(t, remaining(t)));
    pins('P3'); rest('P3').sort(fifo).forEach(t => fwd(t, remaining(t)));
    for (const t of list) { const b = (byTask[t.id] ||= { blocks: [] }); const un = remaining(t) - b.blocks.reduce((a, x) => a + x.hours, 0); b.blocks.sort((x, y) => x.date < y.date ? -1 : 1); b.start = b.blocks[0]?.date; b.unplaced = un > 0.1 ? +un.toFixed(1) : 0; b.finish = b.unplaced ? null : b.blocks.at(-1)?.date; for (const x of b.blocks) L[x.date] = +((L[x.date] || 0) + x.hours).toFixed(2); }
  }
  return { byTask, load, days: days.slice(0, 30) };
}
/** 试算：把候选任务放进去，返回建议交付日、是否可插队、会挤掉谁 */
export function simulate(task, tasks, cfg, today) {
  const others = tasks.filter(t => t.id !== task.id), before = plan(others, cfg, today), t = { ...task, status: '已排期', ts: task.ts || Date.now() }, after = plan([...others, t], cfg, today);
  const bumped = others.filter(o => o.owner === t.owner && before.byTask[o.id]?.finish && (after.byTask[o.id]?.finish || '9999') > before.byTask[o.id].finish)
    .map(o => ({ id: o.id, title: o.title, priority: o.priority, requester: o.requester, owner: o.owner, due: o.due, from: before.byTask[o.id].finish, to: after.byTask[o.id].finish, breaks: !!o.due && after.byTask[o.id].finish > o.due }));
  return { finish: after.byTask[t.id]?.finish || null, start: after.byTask[t.id]?.start || null, bumped };
}
export { nextWorkday, addWorkdays };
