// 管理者清单导入：每人的「每天/每周/每月」动作 → 日常任务（时间灵活）；「按事件」动作 → 工作标准；所在线 → 工作类型
// 只导入动作本身（做什么、交什么、做到什么算完），不导入个人评价
const FREQ = { 每天: 'daily', 每周: 'week', 每月: 'month' }, COLORS = ['#2f6fed', '#1f8a70', '#c2410c', '#7c3aed', '#be185d', '#0e7490', '#a16207', '#4d7c0f'];
const S = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
export function planImport(people, cfg, members) {
  const has = new Set(members.filter(m => !m.disabled && m.role !== 'requester').map(m => m.name)), skip = [], types = [...cfg.types], items = [...cfg.items], routines = [...cfg.routines], add = { types: [], items: [], routines: [] };
  const lines = {}; for (const p of people) if (has.has(p.name) && p.line) (lines[S(p.line, 30)] ||= []).push(p.name);
  for (const [line, who] of Object.entries(lines)) { const t = types.find(x => x.name === line); if (t) continue; const n = { name: line, dept: members.find(m => m.name === who[0])?.dept || '', scope: '', owner: who[0], collaborators: who.slice(1), freq: '', color: COLORS[(types.length + add.types.length) % COLORS.length], enabled: true }; types.push(n); add.types.push(n); }
  for (const p of people) { const name = S(p.name, 30), line = S(p.line, 30); if (!has.has(name)) { skip.push(name); continue; }
    for (const x of Array.isArray(p.sop) ? p.sop.slice(0, 40) : []) { const title = S(x.a, 60); if (!title) continue; const note = [x.o && `交付：${S(x.o, 60)}`, x.ok && `做到：${S(x.ok, 100)}`].filter(Boolean).join('；');
      if (FREQ[x.f]) { if (routines.some(r => r.title === title && r.owners.includes(name))) continue; const r = { id: '', title, dept: members.find(m => m.name === name)?.dept || '', owners: [name], freq: FREQ[x.f], days: [], hours: 0.5, note: S(note, 200), time: '', type: types.some(t => t.name === line) ? line : '', enabled: true }; routines.push(r); add.routines.push(r); }
      else { if (items.some(i => i.name === title && i.owner === name)) continue; const t = types.find(t => t.name === line); if (!t) continue; const it = { id: '', type: line, name: title, dept: members.find(m => m.name === name)?.dept || '', priority: 'P2', owner: name, requester: '', reqPerson: '', hours: 2, leadDays: 0, stdText: S(x.o, 60), flow: S(x.raw && x.raw !== x.f ? `频次：${x.raw}` : '', 300), acceptance: S(x.ok, 500), keywords: [], needsContent: false, enabled: true }; items.push(it); add.items.push(it); } } }
  // 新建的工作类型，「包含哪些事」用这条线的动作拼一句，帮助识别
  for (const t of add.types) t.scope = S([...add.routines, ...add.items].filter(x => (x.type === t.name)).map(x => x.title || x.name).join('、'), 500);
  return { types, items, routines, add, skip: [...new Set(skip)] };
}
