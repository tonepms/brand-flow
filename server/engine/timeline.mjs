// 时段视图：把会议、日常、任务摆到一天的具体时间
import { segsOn, routinesOn, mins } from '../people.mjs';
const RANK = { P0: 0, P1: 1, P2: 2, P3: 3 };
export function timeline(cfg, owner, d, tasks) {
  const segs = segsOn(cfg, owner, d), out = [], occ = []; const meets = (cfg.busy?.[owner]?.[d] || []).filter(b => !b[3]);
  for (const [a, b, title] of meets) { out.push({ s: a, e: b, kind: 'meet', title: title || '会议或日程' }); occ.push([a, b]); }
  const rs = routinesOn(cfg, owner, d), free = () => { const r = []; for (const [x, y] of segs) { let c = x; for (const [a, b] of [...occ].sort((p, q) => p[0] - q[0])) { if (b <= c || a >= y) continue; if (a > c) r.push([c, Math.min(a, y)]); c = Math.max(c, b); } if (c < y) r.push([c, y]); } return r; };
  const put = (need, o, from = 0) => { for (const [x, y] of free()) { if (need <= 0) break; const st = Math.max(x, from), n = Math.min(need, y - st); if (n < Math.min(15, need)) continue; out.push({ s: st, e: st + n, ...o }); occ.push([st, st + n]); need -= n; } return need; };
  const fixed = rs.filter(r => /^\d\d:\d\d$/.test(r.time || '')), loose = rs.filter(r => !fixed.includes(r)); let left = 0;
  for (const r of fixed.sort((a, b) => a.time < b.time ? -1 : 1)) { const n = Math.round((+r.hours || 0) * 60), t = mins(r.time), o = { kind: 'rt', id: r.id, title: r.title }; if (!n) { out.push({ s: t, e: t, ...o }); continue; } if (/会/.test(r.title) && meets.some(m => m[0] < t + n && m[1] > t)) continue; const hit = occ.some(([a, b]) => a < t + n && b > t); if (!hit && segs.some(([x, y]) => t >= x && t + n <= y)) { out.push({ s: t, e: t + n, ...o }); occ.push([t, t + n]); } else left += put(n, o, 0) > 0 ? 1 : 0; }
  const miss = []; const ts = [...tasks].sort((a, b) => (RANK[a.priority] ?? 2) - (RANK[b.priority] ?? 2)); for (const t of ts) { const r = put(Math.round(t.hours * 60), { kind: 'task', id: t.id, title: t.title, pri: t.priority }); if (r > 0) miss.push({ id: t.id, title: t.title, min: r }); }
  for (const r of loose) { const n = Math.round((+r.hours || 0) * 60); if (!n) out.push({ s: segs[0]?.[0] ?? 600, e: segs[0]?.[0] ?? 600, kind: 'rt', id: r.id, title: r.title }); else put(n, { kind: 'rt', id: r.id, title: r.title }); }
  return { segs, items: out.sort((a, b) => a.s - b.s || a.e - b.e), miss };
}
