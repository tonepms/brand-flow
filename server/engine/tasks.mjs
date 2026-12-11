import crypto from 'node:crypto';
import { uid } from '../db.mjs'; import { STATUSES, OPEN, SCHEDULABLE } from '../defaults.mjs';
import { movesOf, MOVE, OFF } from './routine.mjs'; import { routinesOn, segsOn } from '../people.mjs'; import { hiddenWhy } from './scope.mjs'; import { detectRequester } from './requester.mjs'; import { classify, inferDue, checkContent, norm } from './classify.mjs'; import { plan, simulate, refDue } from './schedule.mjs';
import { ymd, validYmd, workdaysBetween, addDays } from './cal.mjs'; import { rulesOf, prioritiesOf } from './rules.mjs';

export class BizError extends Error { constructor(m, code = 400) { super(m); this.code = code; } }
export const SYSTEM = { name: '系统', role: 'system' };
export function makeService(db, { now = () => Date.now(), local = false } = {}) {
  // 个人电脑模式：me=本机成员；一条任务只由「负责人的电脑」（无负责人则部门负责人的电脑）排期、跑规则、发通知，避免多台重复
  let mute = false; const me = () => db.kv.get('me', ''); const quiet = (fn) => { const o = mute; mute = true; try { return fn(); } finally { mute = o; } };
  const responsible = (owner) => !local || (owner && members().find(m => m.name === owner)?.schedulable ? owner === me() : leadOf(owner) === me());
  const fullView = () => { if (!local) return true; const m = members().find(m => m.name === me()); return !!m && (org().on ? !!m.admin : m.role === 'manager'); };
  let cc, cr = -1; const today = () => ymd(now()), cfg = () => { if (cr !== db.rev) { cc = { ...db.config(), deptOf: Object.fromEntries(db.members.all().filter(m => m.dept).map(m => [m.name, m.dept])), people: Object.fromEntries(db.members.all().filter(m => !m.disabled && m.role !== 'requester').map(m => [m.name, m.profile || {}])), busy: db.kv.get('busy') || {}, moves: movesOf(db.daily.all().filter(x => x.note)) }; cr = db.rev; } return cc; }, tasks = () => db.tasks.all(), RO = (n) => rulesOf(cfg(), n);
  const members = () => db.members.all().filter(m => !m.disabled), member = (n) => members().find(m => m.name === n);
  const lead = () => members().find(m => m.lead)?.name || members().find(m => m.role === 'manager')?.name;
  /* 组织架构：有直属上级数据（来自飞书通讯录或手工填写）时，上级能看、能管下级及下级的下级；没有时沿用「管理层看全部」 */
  let oc, ocr = -1; const org = () => { if (ocr !== db.rev) { const ms = members(), kids = {}; for (const m of ms) if (m.leader && m.leader !== m.name) (kids[m.leader] ||= []).push(m.name); oc = { on: ms.some(m => m.leader), kids, under: new Map() }; ocr = db.rev; } return oc; };
  const under = (n) => { const o = org(); if (o.under.has(n)) return o.under.get(n); const out = new Set(), st = [...(o.kids[n] || [])]; while (st.length) { const x = st.pop(); if (out.has(x) || x === n) continue; out.add(x); st.push(...(o.kids[x] || [])); } o.under.set(n, out); return out; };
  const over = (a, name) => !!a && (a.role === 'system' || !!a.admin && local || (org().on ? !!name && under(a.name).has(name) : a.role === 'manager'));
  const bossy = (a) => !!a && (a.role === 'system' || !!a.admin || (org().on ? under(a.name).size > 0 : a.role === 'manager'));
  const sees = (a) => { if (!a) return new Set(); if (a.role === 'system' || a.admin || !org().on && a.role === 'manager') return new Set(members().map(m => m.name)); return new Set([a.name, ...under(a.name)]); };
  const leadOf = (name) => { const m = member(name), l = m?.leader && member(m.leader) ? m.leader : ''; return l || lead(); };
  const isMgr = (a, t) => a.role === 'system' || (t ? over(a, t.owner) || !t.owner && bossy(a) : bossy(a));
  const itemOf = (t) => cfg().items.find(i => i.id === t.itemId);
  const event = (t, kind, text, actor, extra = {}) => db.events.put({ id: uid('e'), ts: now(), taskId: t?.id || null, title: t?.title || '', owner: t?.owner || '', collaborators: t?.collaborators || [], kind, text, actor: actor?.name || '系统', ...(mute ? { mirrored: true } : {}), ...extra });
  /** 通知只写发件箱，真正发送由 notify 模块按开关处理 */
  function notify(names, kind, t, text, { urgent = false, key, coalesce, delayMs = 0 } = {}) { if (mute) return;
    for (const to of [...new Set([names].flat().filter(Boolean))]) { const id = key ? `n:${key}:${to}` : uid('n'); if (key && db.outbox.get(id)) continue;
      const toId = t && to === t.reqOwner ? t.reqOwnerId || '' : t && to === t.requester ? t.requesterId || '' : ''; if (toId === 'ext') { if (!db.outbox.get('x' + id)) db.outbox.put({ id: 'x' + id, ts: now(), to, kind, taskId: t?.id || null, title: t?.title || '', text, status: 'skipped', error: '' }); continue; } if (coalesce) { const old = db.outbox.recent(300).find(o => o.status === 'pending' && o.coalesce === coalesce && o.to === to); if (old) { db.outbox.put({ ...old, text }); continue; } }
      db.outbox.put({ id, ts: now(), to, toId, kind, taskId: t?.id || null, title: t?.title || '', text, urgent, coalesce: coalesce || '', status: 'pending', ...(delayMs ? { retryAt: now() + delayMs } : {}) }); } }
  const who = (t) => t.reqOwner || t.requester;
  const missing = (t) => { const m = []; if (!t.title) m.push('需求名称'); if (!t.type) m.push('工作类型'); if (!t.usage) m.push('用在哪'); if (!t.requestedDue) m.push('要求交付日'); if (!t.content) m.push('定稿内容'); return m; };
  // 设计类缺定稿内容 = 硬性缺失；其余缺项按来源：人工模板提需必须齐全，聊天/日报里内部派活不强制
  const hardMissing = (t) => { const it = itemOf(t), m = missing(t); if (t.fromTemplate) return m; return m.filter(x => x === '需求名称' || x === '工作类型' || (x === '定稿内容' && it?.needsContent && RO(t.owner).contentFirst)); };

  function evaluate(t, actor = SYSTEM) {
    const c = cfg(), r = classify(`${t.title} ${t.content || ''}`.slice(0, 600), c, null, { owner: t.owner || '' }), reasons = [];
    if (r.excluded) return { excluded: true, reasons: r.reasons };
    const it = (t.itemId && c.items.find(i => i.id === t.itemId)) || (t.type && t.type !== r.type ? c.items.find(i => i.enabled && i.type === t.type && i.keywords.some(k => t.title.includes(k))) || c.items.find(i => i.enabled && i.type === t.type && i.priority !== 'P0') : r.item);
    const type = t.type || r.type, ty = c.types.find(x => x.name === type); reasons.push(...r.reasons);
    let owner = t.owner; if (!owner) { owner = [it?.owner, ty?.owner, leadOf(t.requester)].find(n => member(n)?.schedulable) || leadOf(t.requester); if (['各自', '指定人'].includes(it?.owner) && member(t.requester)?.schedulable) owner = t.requester; reasons.push(`按职责分给 ${owner}`); }
    const collaborators = (t.collaborators?.length ? t.collaborators : ty?.collaborators || []).filter(x => x !== owner && member(x));
    let priority = t.priority || (r.urgent ? 'P0' : it?.priority || r.priority);
    // 按提需人角色的最低级别：比如本部门规定管理层提的至少 P1（只在没手动定级时生效，只升不降）
    if (!t.priority) { const role = member(t.requester)?.role || 'requester', fl = rulesOf(c, owner).rolePri?.[role]; if (fl && fl < priority) { reasons.push(`${{ manager: '管理层', executor: '执行层', requester: '需求方' }[role]}提的需求至少 ${fl}（${member(owner)?.dept || '部门'}规则）`); priority = fl; } }
    const hours = t.hours || it?.hours || 4;
    const d = t.requestedDue ? { due: t.requestedDue, why: '提需填写' } : inferDue(t.title, it, ymd(t.ts || now()), c);
    if (d.due && d.why !== '提需填写') reasons.push(`要求交付日 ${d.due}（${d.why}）`);
    // 插队判断：P0 才能打断；谁有权见 SOP。无权者先按原级别排，等负责人批准
    let jump = { allowed: false, needApproval: false, reason: `${priority} 不插队，进正常排期` };
    if (prioritiesOf(c, owner).find(p => p.id === priority)?.canInterrupt) {
      const direct = !!t.jumpApproved || !!rulesOf(c, owner).autoApprove || (rulesOf(c, owner).managerP0Direct && member(t.requester)?.role === 'manager' && t.trustedRequester);
      jump = direct ? { allowed: true, needApproval: false, reason: t.jumpApproved ? `${t.jumpApproved} 已批准插队` : rulesOf(c, owner).autoApprove ? '默认批准插队' : `管理层 ${t.requester} 点名，直接插队` } : { allowed: false, needApproval: true, reason: `符合 P0 条件，等 ${leadOf(t.owner)} 批准插队` };
    }
    const draft = { ...t, type, itemId: it?.id || '', owner, collaborators, priority, hours, requestedDue: d.due, acceptance: t.acceptance || it?.acceptance || '' };
    const jumpSim = priority === 'P0' ? simulate({ ...draft, priority: 'P0' }, tasks(), c, today()) : null;
    const base = priority === 'P0' && !jump.allowed ? 'P1' : priority;
    const sim = jump.allowed ? jumpSim : simulate({ ...draft, priority: base }, tasks(), c, today());
    const suggested = rulesOf(c, owner).hoursRef ? d.due && d.due >= today() ? d.due : refDue({ ...draft, priority: base }, c, today()) : sim.finish && d.due && d.due > sim.finish ? d.due : sim.finish;
    const late = !rulesOf(c, owner).hoursRef && !!(d.due && sim.finish && sim.finish > d.due); if (late) reasons.push(`最早 ${sim.finish} 能完成，晚于要求的 ${d.due}`);
    // 负责人排不过来时给出备选人（只建议，不自动改派）
    let alt = null; if (late) for (const m of members().filter(m => m.schedulable && (ty?.collaborators || []).includes(m.name) && m.name !== owner)) { const s = simulate({ ...draft, owner: m.name, priority: base }, tasks(), c, today()); if (s.finish && s.finish < sim.finish && (!alt || s.finish < alt.finish)) alt = { owner: m.name, finish: s.finish }; }
    if (alt) reasons.push(`${alt.owner} ${alt.finish} 可完成，可考虑改派`);
    return { type, itemId: it?.id || '', itemName: it?.name || '', owner, collaborators, priority, effectivePriority: base, hours, requestedDue: d.due, suggestedDue: suggested, start: sim.start, forecast: sim.finish, late, alt, jump, bumped: (jump.allowed ? sim : jumpSim)?.bumped || [], acceptance: draft.acceptance, confidence: r.confidence, reasons };
  }
  const refresh = () => { { const R = cfg().rules, d = today(); for (const t of tasks()) { const h = hiddenWhy(t, R, d); if ((t.hidden || '') !== h) db.tasks.put({ ...t, hidden: h, ...(h ? { atRisk: false } : {}) }); } }
    const p = plan(tasks().map(t => ({ ...t, priority: t.effectivePriority || t.priority })), cfg(), today());
    for (const t of tasks()) { const b = SCHEDULABLE.has(t.status) ? p.byTask[t.id] : null, f = b?.finish || null, s = b?.start || null, atRisk = !RO(t.owner).hoursRef && !!(f && t.due && f > t.due);
      if (t.forecast !== f || t.plannedStart !== s || !!t.atRisk !== atRisk) db.tasks.put({ ...t, forecast: f, plannedStart: s, atRisk }); } return p; };
  const clean = (o) => { const s = (v, n = 200) => String(v ?? '').trim().slice(0, n), out = {};
    for (const k of ['title', 'type', 'itemId', 'owner', 'requester', 'reqOwner', 'reqOwnerId', 'requesterId', 'usage', 'blocker', 'delayReason', 'cancelReason']) if (k in o) out[k] = s(o[k]);
    for (const k of ['reqOwnerId', 'requesterId']) if (k in out && out[k] && out[k] !== 'ext' && !/^o[nu]_[A-Za-z0-9]+$/.test(out[k])) out[k] = '';
    for (const k of ['content', 'acceptance', 'note']) if (k in o) out[k] = s(o[k], 8000);
    if ('priority' in o) { if (o.priority && !cfg().priorities.some(p => p.id === o.priority)) throw new BizError('优先级不存在'); out.priority = o.priority; }
    if ('type' in out && out.type && !cfg().types.some(t => t.name === out.type)) throw new BizError(`工作类型「${out.type}」不存在`);
    for (const k of ['requestedDue', 'due', 'startOn', 'startedOn']) if (k in o) { if (o[k] && !validYmd(o[k])) throw new BizError('日期格式应为 YYYY-MM-DD'); out[k] = o[k] || null; }
    if ('parent' in o) out.parent = s(o.parent, 40);
    if ('parallel' in o) out.parallel = o.parallel === true || o.parallel === 'on' || o.parallel === 'true' || o.parallel === 1;
    if ('progress' in o) { const n = Number(o.progress); if (!(n >= 0 && n <= 100)) throw new BizError('进度应为 0-100'); out.progress = Math.round(n); }
    if ('hours' in o) { const n = Number(o.hours); if (!(n > 0 && n <= 400)) throw new BizError('工时应大于 0'); out.hours = n; }
    if ('collaborators' in o) out.collaborators = (Array.isArray(o.collaborators) ? o.collaborators : String(o.collaborators).split(/[、,，]/)).map(x => s(x, 30)).filter(Boolean);
    if (out.owner && !member(out.owner)) throw new BizError(`负责人「${out.owner}」不在人员表里`); return out; };
  /** 子项只挂一层：项目本身不能再属于别的项目，有子项的任务也不能挂到别处 */
  const chkParent = (id, p) => { if (!p) return; const P = db.tasks.get(p); if (!P) throw new BizError('所属项目不存在'); if (p === id) throw new BizError('不能挂在自己下面'); if (P.parent) throw new BizError(`「${P.title}」本身是子项，只能挂到它的项目「${db.tasks.get(P.parent)?.title || ''}」下`); if (id && tasks().some(x => x.parent === id && !['已取消'].includes(x.status))) throw new BizError('这个任务下面有子项，不能再挂到别的项目下'); };
  const nextNo = () => { if (local) return 'L' + uid(); const n = db.kv.get('seq', 0) + 1; db.kv.set('seq', n); return 'BR' + String(n).padStart(4, '0'); };

  function create(input, actor, { trusted = false, source = null, fromTemplate = false, status } = {}) { return db.tx(() => {
    const f = clean(input); if (!f.title) throw new BizError('需求名称必填'); chkParent(null, f.parent); { const P = f.parent && db.tasks.get(f.parent); if (P && !f.requester && P.requester) { f.requester = P.requester; if (P.requesterId) f.requesterId = P.requesterId; } }
    const t = { id: nextNo(), ts: now(), progress: 0, collaborators: [], content: '', usage: '', status: '待评估', ...f, requester: f.requester || (source?.kind === '多维表格' ? '' : actor.name), trustedRequester: trusted, fromTemplate, source, createdBy: actor.name, progressTs: now() };
    if (status === '已交付') { const ev = evaluate({ ...t }); if (ev.excluded) return exclude(t, ev); Object.assign(t, { status, progress: 100, type: ev.type, itemId: ev.itemId, owner: t.owner || ev.owner, priority: ev.priority, hours: ev.hours, deliveredTs: now(), due: null }); db.tasks.put(t); event(t, '补录', '按日报补录为已交付', actor); return t; }
    const ev = evaluate(t); if (ev.excluded) return exclude(t, ev);
    Object.assign(t, { type: ev.type, itemId: ev.itemId, owner: ev.owner, collaborators: ev.collaborators, priority: ev.priority, hours: ev.hours, requestedDue: ev.requestedDue, acceptance: ev.acceptance });
    // 没写是谁提的（或只是负责人自己录入）→ 用工作标准里登记的需求方、需求人
    { const it = itemOf(t); if (it?.requester && (!f.requester || f.requester === ev.owner)) { t.requester = it.requester; t.requesterId = ''; t.reqFrom = '工作标准'; } if (it?.reqPerson && !t.reqOwner) { t.reqOwner = it.reqPerson; t.reqOwnerId = ''; } }
    t.evaluation = ev; t.missing = hardMissing(t); db.tasks.put(t); event(t, '新需求', `${t.requester} 提出，识别为「${t.type}${ev.itemName ? ' / ' + ev.itemName : ''}」${t.priority}`, actor);
    if (t.missing.length) { event(t, '缺内容', '缺：' + t.missing.join('、'), actor); notify(who(t), '缺内容', t, `需求「${t.title}」还缺：${t.missing.join('、')}。补齐后才能进排期。`, { key: `miss0:${t.id}` }); return t; }
    if (!fullView() && t.owner !== me()) { t.needPlan = true; db.tasks.put(t); event(t, '待排期', `等 ${t.owner} 的电脑排期`, actor); return t; }   // 看不到对方的排期，不替对方算
    return scheduleIn(t, ev, actor); }); }
  const fromPlan = (t) => t.source?.kind === 'doc' && !!t.source.plan;
  /** 以前因为缺定稿停在待评估的，由负责人的电脑补排：有文档日期照用，没有就按算出来的；不改其他任务的日期，只发一条汇总 */
  function releaseHeld() { return db.tx(() => { const cand = new Map(db.candidates.all().filter(c => c.resultId).map(c => [c.resultId, c])), doc = (t) => { const c = cand.get(t.id); return c?.plan || c?.source?.kind === 'doc' ? c : null; }, d = today(), fix = [], l = tasks().filter(t => !t.hidden && responsible(t.owner));
    for (const t of l) { const c = doc(t); if (c && t.status !== '已取消' && !t.source?.plan) { fix.push([{ ...t, source: { ...(t.source || {}), kind: 'doc', name: c.source?.name || '排期文档', plan: true }, requestedDue: t.requestedDue || c.due || null }, t]); } }
    for (const [n, o] of fix) { const auto = o.status === '已排期' && !(o.progress > 0) && n.requestedDue && n.requestedDue >= d && o.due && o.due > n.requestedDue && o.evaluation?.suggestedDue === o.due; if (auto) { n.due = n.requestedDue; n.overdue = false; event(n, '变更', `承诺交付日：${o.due} → ${n.due}（按排期文档）`, SYSTEM); } db.tasks.put(n); }
    for (const t of tasks()) if (t.jumpPending && RO(t.owner).autoApprove && !t.hidden && SCHEDULABLE.has(t.status) && responsible(t.owner)) { const n = { ...t, jumpPending: false, jumpApproved: '默认批准' }, ev = evaluate(n); event(n, '批准插队', '默认批准', SYSTEM); if (!ev.excluded) { n.effectivePriority = ev.effectivePriority; db.tasks.put(n); } }
    const held = tasks().filter(t => !t.hidden && t.status === '待评估' && !t.needPlan && t.missing?.length && responsible(t.owner) && !hardMissing(t).length), due = (t) => t.requestedDue && t.requestedDue >= d ? t.requestedDue : '9999'; held.sort((a, b) => due(a).localeCompare(due(b))); const did = [];
    held.forEach((t, i) => { const ev = evaluate({ ...t, missing: [] }); if (ev.excluded) return; const n = { ...t, status: '已排期', missing: [], queueTs: now() + i, effectivePriority: ev.effectivePriority, jumpPending: ev.jump.needApproval, evaluation: ev, type: t.type || ev.type }; n.due = due(t) < '9999' ? t.requestedDue : null; if (RO(n.owner).autoStart && !n.due) { n.status = '进行中'; n.startedOn ||= d; n.autoStart = true; n.progressTs = now(); } db.tasks.put(n); did.push(n.id); });
    if (!did.length) { if (fix.length) refresh(); return 0; }
    // 排期文档来的，同级里按文档日期先后
    tasks().filter(t => fromPlan(t) && t.status === '已排期' && responsible(t.owner) && t.due).sort((a, b) => a.due.localeCompare(b.due)).forEach((t, i) => db.tasks.put({ ...t, queueTs: now() + i }));
    const p = refresh(); for (const id of did) { const t = db.tasks.get(id), n = t.due ? t : { ...t, due: RO(t.owner).hoursRef ? refDue(t, cfg(), d) : p.byTask[id]?.finish || null }; db.tasks.put(n); event(n, '已排期', `${n.owner} 负责，交付日 ${n.due || '待定'}（不再等定稿）`, SYSTEM); const w = who(n); if (w && w !== n.owner && w !== me()) notify(w, '已排期', n, `你的需求「${n.title}」已排期：${n.owner} 负责，${n.due || '日期待定'} 交付。`); }
    refresh(); notify([...new Set(did.map(i => db.tasks.get(i).owner)), ...did.map(i => leadOf(db.tasks.get(i).owner))], '新任务', null, `${[...new Set(did.map(i => db.tasks.get(i).owner))].join('、')} 有 ${did.length} 项之前缺定稿的任务已直接排期`, { key: `held:${d}:${did.length}` }); return did.length; }); }
  /** 别的电脑提给我的任务，由我的电脑排期 */
  function planPending() { return db.tx(() => { let n = 0; for (const t of tasks()) if (t.needPlan && t.status === '待评估' && responsible(t.owner)) { const x = { ...t, needPlan: false }, ev = evaluate(x); if (!ev.excluded) { scheduleIn(x, ev, { name: me() || '系统', role: 'system' }); n++; } } return n; }); }
  function exclude(t, ev) { db.risks.put({ id: 'r' + crypto.createHash('sha1').update(t.title + '|' + (t.requester || '')).digest('hex').slice(0, 16), ts: now(), text: t.title, who: t.requester, source: t.source, reason: ev.reasons[0] }); return { excluded: true, reason: ev.reasons[0] }; }

  /** 进排期；P0 有权直接插队并顺延，无权则待批 */
  function scheduleIn(t, ev, actor) {
    const before = plan(tasks().map(x => ({ ...x, priority: x.effectivePriority || x.priority })), cfg(), today());
    t.status = '已排期'; t.missing = []; t.queueTs ??= now(); t.effectivePriority = ev.effectivePriority; t.evaluation = ev;
    const fixed = fromPlan(t) && t.requestedDue && t.requestedDue >= today();   // 排期文档里写好的日期照用，排不下只标风险
    t.due = fixed ? t.requestedDue : RO(t.owner).hoursRef ? ev.suggestedDue : ev.effectivePriority === 'P0' ? (ev.requestedDue && ev.requestedDue >= ev.forecast ? ev.requestedDue : ev.forecast) : ev.suggestedDue; t.jumpPending = ev.jump.needApproval; if (RO(t.owner).autoStart && !fixed && !(t.startOn > today())) { t.status = '进行中'; t.startedOn ||= today(); t.autoStart = true; t.progressTs = now(); } db.tasks.put(t);
    event(t, '已排期', `${t.owner} 负责，承诺交付日 ${t.due}${t.status === '进行中' ? '，今天开始' : ''}`, actor);
    if (fromPlan(t)) { const n = tasks().filter(x => fromPlan(x) && x.owner === t.owner && SCHEDULABLE.has(x.status) && x.source.name === t.source.name).length; notify([t.owner, leadOf(t.owner) === actor.name ? '' : leadOf(t.owner)], '新任务', null, `排期文档「${t.source.name}」已排入 ${n} 项，${t.owner} 负责`, { coalesce: `plan:${t.owner}:${t.source.name}`, delayMs: 300e3 }); }
    else notify([t.owner, leadOf(t.owner) === actor.name ? '' : leadOf(t.owner)], '新任务', t, `【${t.priority}】${t.title}｜负责人 ${t.owner}${who(t) && who(t) !== t.owner ? `｜需求方 ${who(t)}` : ''}${t.status === '进行中' ? '｜今天开始' : ''}｜交付日 ${t.due}${ev.late ? `（要求 ${ev.requestedDue}，排不下）` : ''}`, { urgent: t.priority === 'P0' });
    if (who(t) !== t.owner && who(t) !== actor.name) notify(who(t), '已排期', t, `你的需求「${t.title}」已排期：${t.owner} 负责，${t.due} 交付${ev.late ? `，晚于你要求的 ${ev.requestedDue}，有异议请找 ${leadOf(t.owner)}` : ''}。`);
    if (t.jumpPending) { event(t, '申请插队', ev.jump.reason, actor); notify(leadOf(t.owner), '待批插队', t, `「${t.title}」符合 P0，是否插队？${ev.bumped.length ? `会顺延：${ev.bumped.map(b => `${b.title}（${b.from}→${b.to}）`).join('；')}` : '不影响其他任务。'}`, { urgent: true }); }
    const after = refresh(); if (!fixed) shiftBumped(t, before, after, actor);
    return db.tasks.get(t.id); }
  /** 新需求占了时间，级别更低的自动顺延承诺日并通知；有明确固定日期的 P1 只预警，不擅自改 */
  const RANK = { P0: 0, P1: 1, P2: 2, P3: 3 }, lv = (t) => RANK[t.effectivePriority || t.priority] ?? 2, pinned = (t) => lv(t) === 1 && !!(t.requestedDue || t.legacy && t.due);
  function shiftBumped(cause, before, after, actor, why) { if (RO(cause.owner).hoursRef) return; const c = cfg(), reason = why || `「${cause.title}」（${cause.effectivePriority || cause.priority}）排入`;
    for (const o of tasks().filter(o => o.id !== cause.id && o.owner === cause.owner && SCHEDULABLE.has(o.status) && o.due && !o.hidden)) { const f0 = before.byTask[o.id]?.finish, f1 = after.byTask[o.id]?.finish; if (!f0 || f0 > o.due || f1 && f1 <= o.due || f1 && f1 <= f0) continue;
      const lower = why || lv(o) > lv(cause) || lv(cause) === 0 && lv(o) > 0; if (!lower) continue;
      if (RO(o.owner).autoShiftBumped && f1 && !pinned(o)) { const n = { ...o, due: f1, atRisk: false, shiftedBy: cause.id || '', overdue: false, warned: null }; db.tasks.put(n); event(n, '顺延', `${reason}，交付日 ${o.due} → ${f1}`, actor, { from: o.due, to: f1 }); notify([RO(o.owner).notifySchedule ? who(o) : '', o.owner, leadOf(o.owner)], '交付日变更', n, `「${o.title}」交付日 ${o.due} → ${f1}，原因：${reason}。`); }
      else { event(o, '延期风险', `${reason}，预计 ${f1 || '排不下'}，晚于 ${o.due}`, actor); notify([leadOf(o.owner), o.owner], '延期风险', o, `「${o.title}」有固定交付日 ${o.due}，${reason}后预计 ${f1 || '排不下'} 完成，需要调整。`, { urgent: true }); } } }
  /** 档案（请假、上下班）或日历变化后，重新检查受影响的任务 */
  function replan(owner, reason, change) { return db.tx(() => { const pl = () => plan(tasks().map(x => ({ ...x, priority: x.effectivePriority || x.priority })), cfg(), today()), before = pl(); change(); cr = -1; const after = refresh(); if (responsible(owner)) shiftBumped({ id: '', owner, title: reason, priority: 'P0', effectivePriority: 'P0' }, before, after, SYSTEM, reason); return after; }); }
  /** 没有需求方的任务自动识别（不写表，各电脑算出来一致；人工填过的不动） */
  function fillRequester(t, staffMore = []) { if (t.requester) return null; const ms = db.members.all(), r = detectRequester(t, { known: [...new Set([...ms.filter(m => m.role === 'requester').map(m => m.name), ...tasks().filter(x => x.reqFrom === '提需人列').map(x => x.requester)])], staff: [...new Set([...ms.filter(m => m.role !== 'requester').map(m => m.name), ...staffMore])] }); return r ? { requester: r.name, reqFrom: r.from } : null; }
  /** 某一次日常改期 / 取消；to 为空=当天取消。只影响这一次 */
  function moveRoutine({ id, from, to, time = '', owners }, actor) { return db.tx(() => {
    const r = cfg().routines.find(x => x.id === id); if (!r) throw new BizError('日常任务不存在', 404); if (!validYmd(from) || to && !validYmd(to)) throw new BizError('日期格式不正确'); if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new BizError('时间格式应为 HH:MM'); if (to && to < today()) throw new BizError('不能改到过去');
    let who = (owners?.length ? owners : isMgr(actor) ? r.owners : [actor.name]).filter(n => r.owners.includes(n)); if (!isMgr(actor)) { if (who.some(n => n !== actor.name) || !who.length) throw new BizError('只能改自己的日常', 403); }
    who = who.filter(n => routinesOn(cfg(), n, from).some(x => x.id === id)); if (!who.length) throw new BizError(`${from} 没有「${r.title}」`); const rest = to ? who.filter(n => !segsOn(cfg(), n, to).length) : []; if (rest.length) throw new BizError(`${rest.join('、')} ${to} 休息或请假`);
    const before = plan(tasks().map(x => ({ ...x, priority: x.effectivePriority || x.priority })), cfg(), today());
    for (const n of who) { const cur = routinesOn(cfg(), n, from).find(x => x.id === id), src = cur?.moved || from, key = `${id}#${src}#${n}`, old = db.daily.get(key); if (old?.done && src === from) throw new BizError(`${n} ${from} 的「${r.title}」已经打勾，不能改期`); db.daily.put({ ts: now(), ...(old || {}), id: key, title: r.title, owner: n, date: src, done: false, doneAt: '', note: !to ? OFF : to === src && !time ? '' : `改到 ${to}${time ? ' ' + time : ''}` }); }
    event(null, '日常改期', `${who.join('、')} 的「${r.title}」${from} ${to ? `→ ${to}${time ? ' ' + time : ''}` : '当天取消'}`, actor); notify(who.filter(n => n !== actor.name), '日常改期', null, `「${r.title}」${from} ${to ? `改到 ${to}${time ? ' ' + time : ''}` : '当天取消'}（${actor.name}）`);
    cr = -1; const after = refresh(); for (const n of who) if (responsible(n)) shiftBumped({ id: '', owner: n, title: r.title, priority: 'P0', effectivePriority: 'P0' }, before, after, SYSTEM, `「${r.title}」改期`); return { title: r.title, who, due: to || '' }; }); }
  /** 自动评级排期：给没负责人、没交付日、已过期的任务算建议 */
  const sizeOf = (h) => h <= 2 ? 'S' : h <= 6 ? 'M' : h <= 16 ? 'L' : 'XL';
  const projOf = (t) => String(t.extra?.所属项目 || '').split('、').filter(Boolean);
  /** 还能捞回来的历史项目：没被砍，但任务因超出时间范围或负责人离职没在统计里 */
  function oldProjects() { const cut = new Set(cfg().rules.excludeProjects || []), m = {}; for (const t of tasks()) if (t.hidden && SCHEDULABLE.has(t.status)) for (const n of projOf(t)) if (!cut.has(n)) m[n] = (m[n] || 0) + 1; return Object.entries(m).map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n); }
  function proposals(project = '') { const c = cfg(), gone = new Set(c.rules.excludePeople || []), pick0 = project && !(c.rules.excludeProjects || []).includes(project) ? project : '', d = today(), all = tasks(), pick = new Map();
    for (const t of all) { const inP = pick0 && projOf(t).includes(pick0), left = inP && !t.owner && t.ownerRaw && String(t.ownerRaw).split('、').every(n => gone.has(n)); if (!SCHEDULABLE.has(t.status) || t.paused || t.hidden && !inP || pick0 && !inP || !t.owner && t.ownerRaw && !left || !fullView() && t.owner !== me()) continue; const no = !t.owner, nd = !t.due, od = t.due && t.due < d; if (!no && !nd && !od) continue; const k = classify(`${t.title} ${t.content || ''}`.slice(0, 400), c), pj = projOf(t).map(n => c.types.filter(y => y.enabled && n.includes(y.name)).sort((a, b) => b.name.length - a.name.length)[0]).find(Boolean), it = pj ? null : c.items.find(i => i.id === t.itemId) || k.item, ty = pj || c.types.find(x => x.name === (t.type || k.type)),   // 项目名里写明了类型（如「中央素材库建设」），以项目为准，不看标题里的零散词
        x = { ...t, hidden: '' }, why = left ? [`原负责人${t.ownerRaw}已离职`] : [];
      if (pj && x.type !== pj.name) { x.type = pj.name; x.itemId = ''; } if (pj && t.legacy && t.prioRaw === '') { x.priority = x.effectivePriority = 'P2'; x.hours = 4; }   // 表格没填级别时按常规，不沿用标题猜出来的
      if (no) { x.owner = [it?.owner, ty?.owner, leadOf(t.requester || t.owner)].find(n => member(n)?.schedulable) || ''; if (!x.owner) continue; why.push(it?.owner === x.owner ? `「${it.name}」由${x.owner}负责` : ty?.owner === x.owner ? `${pj ? '所属项目是' : ''}「${ty.name}」${pj ? '类' : ''}，主责是${x.owner}` : `没有对应职责，先给${x.owner}`); }
      if (t.prioRaw === '' && it) { const p = it.priority === 'P0' ? 'P1' : it.priority; if (p !== t.priority) { x.priority = x.effectivePriority = p; why.push(`按「${it.name}」评为 ${p}`); } } if (t.legacy && it && t.hours !== it.hours && t.hours === 4) { x.hours = it.hours; } pick.set(t.id, { x, why, kind: od ? 'overdue' : no ? 'owner' : 'due' }); }
    // 同级的按原来的开始时间先后排，排在现有任务之后
    const startOf = (t) => t.startedOn || t.extra?.开始时间 || (t.bornTs ? ymd(t.bornTs) : '9999'); [...pick.values()].sort((a, b) => startOf(a.x).localeCompare(startOf(b.x)) || (a.x.bornTs || 0) - (b.x.bornTs || 0)).forEach((v, i) => { if (v.x.legacy) v.x.queueTs = now() + i; });
    const p = plan(all.map(t => { const x = pick.get(t.id)?.x || t; return { ...x, priority: x.effectivePriority || x.priority }; }), c, d);
    return [...pick].map(([id, { x, why, kind }]) => { const t = all.find(q => q.id === id), hr = rulesOf(c, x.owner).hoursRef, f = hr ? refDue(x, c, d) : p.byTask[id]?.finish; if (!f) return null; why.push(hr ? `参考工时约 ${x.hours} 小时，交付日 ${f}，本人可改` : `工作量 ${sizeOf(x.hours)}（约 ${x.hours} 小时），${kind === 'overdue' ? `原定 ${t.due} 已过，` : ''}排到 ${f} 完成`); return { id, title: t.title, kind, size: sizeOf(x.hours), cur: { owner: t.owner, priority: t.priority, due: t.due }, sugg: { owner: x.owner, priority: x.priority, due: f, hours: x.hours, type: x.type, queueTs: x.queueTs }, start: startOf(t), why }; }).filter(Boolean).sort((a, b) => a.sugg.owner.localeCompare(b.sugg.owner, 'zh') || a.sugg.due.localeCompare(b.sugg.due)); }
  /** 自动排期：本人的任务由本人电脑立即排；管理员电脑兜底（没负责人的，或对方 10 分钟没排的），避免两台同时排 */
  const firstSeen = new Map();
  function autoPlan() { const l = proposals().filter(q => RO(q.sugg.owner || q.cur.owner).autoPlan),   /* 没负责人、没交付日、已过期的都自动评级排期，不用人点 */ ids = new Set(l.map(q => q.id)), adm = !local || !!members().find(m => m.name === me())?.admin; for (const k of [...firstSeen.keys()]) if (!ids.has(k)) firstSeen.delete(k); const go = l.filter(q => { if (!firstSeen.has(q.id)) firstSeen.set(q.id, now()); return local && q.cur.owner && q.cur.owner === me() || adm && (!q.cur.owner && fullView() || now() - firstSeen.get(q.id) >= 600e3); }); return go.length ? applyProposals(go.map(q => q.id), SYSTEM).ok.length : 0; }
  function applyProposals(ids, actor, project = '') { if (!isMgr(actor)) throw new BizError('由管理层确认', 403); const want = new Set(ids), ok = [], fail = []; for (const q of proposals(project)) { if (!want.has(q.id)) continue; try { db.tx(() => { const t = get(q.id), u = {}; if (q.sugg.owner !== t.owner) u.owner = q.sugg.owner; if (q.sugg.priority !== t.priority) u.priority = q.sugg.priority; if (q.sugg.hours !== t.hours) u.hours = q.sugg.hours; if (q.sugg.type && q.sugg.type !== t.type) u.type = q.sugg.type; if (q.sugg.queueTs) db.tasks.put({ ...t, queueTs: q.sugg.queueTs }); if (q.kind !== 'overdue') u.due = q.sugg.due; if (Object.keys(u).length) update(q.id, u, actor, { via: '自动排期' }); if (q.kind === 'overdue') delay(q.id, q.sugg.due, `自动重排（原定 ${t.due} 已过）`, actor); }); ok.push(q.id); } catch (e) { fail.push({ id: q.id, title: q.title, error: e.message }); } } return { ok, fail }; }

  const get = (id) => { const t = db.tasks.get(id); if (!t) throw new BizError('任务不存在', 404); return t; };
  const involved = (t, a) => t.owner === a.name || (t.collaborators || []).includes(a.name);
  const canView = (t, a) => isMgr(a, t) || involved(t, a) || t.requester === a.name || t.reqOwner === a.name;
  const ch0 = (f, t) => Object.keys(f).filter(k => JSON.stringify(f[k] ?? '') !== JSON.stringify(t[k] ?? ''));
  const EXEC = new Set(['parent', 'parallel', 'startedOn', 'requester', 'requesterId', 'reqOwner', 'reqOwnerId', 'progress', 'blocker', 'content', 'usage', 'note', 'delayReason']);
  // 执行层可改的列：固定的 + 管理层在设置里放开的（只限自己负责的任务）
  const mayEdit = (t, a, k) => isMgr(a, t) || EXEC.has(k) || t.owner === a.name && (RO(t.owner).execEdit || []).includes(k === 'itemId' ? 'type' : k);
  const LABEL = { parent: '所属项目', parallel: '可同时进行', startedOn: '开始日', startOn: '计划开始日', reqOwner: '需求负责人', title: '名称', type: '类型', itemId: '工作项', owner: '负责人', priority: '优先级', due: '承诺交付日', requestedDue: '要求交付日', progress: '进度', content: '定稿内容', usage: '用在哪', blocker: '卡点', hours: '工时', collaborators: '协作人', requester: '需求方', acceptance: '验收标准', note: '备注' };
  /** 修改字段。通知只在 owner/due/priority 变化时发给关联人 */
  function update(id, input, actor, { via = '手动' } = {}) { return db.tx(() => {
    const t = get(id); if (!canView(t, actor)) throw new BizError('没有权限', 403); const f = clean(input);
    if (!isMgr(actor, t)) { const bad = Object.keys(f).filter(k => !mayEdit(t, actor, k) && JSON.stringify(f[k] ?? '') !== JSON.stringify(t[k] ?? '')); if (bad.length) throw new BizError(`「${bad.map(k => LABEL[k] || k).join('、')}」只有${t.owner === actor.name ? '' : '负责人或'}管理层能改`, 403); for (const k of ['due', 'startOn']) if (f[k] && f[k] !== t[k] && f[k] < today()) throw new BizError(`${LABEL[k]}不能早于今天`); if (!OPEN.has(t.status) && ch0(f, t).some(k => ['priority', 'due', 'startOn', 'hours', 'owner', 'type', 'title'].includes(k))) throw new BizError(`任务已是「${t.status}」，要改请找管理层`, 403); if (t.due && 'due' in f && !f.due) throw new BizError('交付日不能清空'); if (t.owner !== actor.name && 'progress' in f && f.progress !== t.progress) throw new BizError('进度由负责人更新', 403); if (!involved(t, actor)) { const b2 = ch0(f, t).filter(k => !['content', 'usage'].includes(k)); if (b2.length) throw new BizError('需求方只能补充定稿内容和用途', 403); } }
    if ('title' in f && !f.title) throw new BizError('需求名称必填');
    if ('parent' in f && f.parent !== (t.parent || '')) chkParent(id, f.parent);
    if ('progress' in f && ['待验收', '已交付', '已归档', '已取消'].includes(t.status) && f.progress !== t.progress) throw new BizError(`任务已是「${t.status}」，不能改进度`);
    const ch = Object.keys(f).filter(k => JSON.stringify(f[k] ?? '') !== JSON.stringify(t[k] ?? '')); if (!ch.length) return t;
    const n = { ...t, ...f, legacy: false };
    if (ch.includes('progress')) { n.progressTs = now(); if (n.status === '已排期' && n.progress > 0) { n.status = '进行中'; n.startedOn ||= today(); } n.stuck = false; }
    if (ch.includes('blocker')) { n.stuck = !!n.blocker; if (n.blocker) notify([leadOf(n.owner)].filter(x => x !== actor.name), '卡住', n, `「${n.title}」卡住：${n.blocker}（${n.owner}）`); }
    if (ch.includes('priority')) { n.effectivePriority = n.priority; n.jumpPending = false; if (n.priority === 'P0' && isMgr(actor, t)) n.jumpApproved = actor.name; else if (n.priority === 'P0' && actor.role === 'executor' && RO(n.owner).autoApprove) n.jumpApproved = '默认批准'; else if (n.priority === 'P0' && actor.role === 'executor') { n.effectivePriority = t.effectivePriority && t.effectivePriority !== 'P0' ? t.effectivePriority : 'P1'; n.jumpPending = true; } }
    const self = actor.role === 'executor'; if (self && ch.includes('due') && t.due && n.due > t.due) n.delays = (t.delays || 0) + 1;   // 自己往后改，也算一次延期
    if (ch.includes('itemId')) { const it = itemOf(n); if (it && !ch.includes('type')) n.type = it.type; if (it && !ch.includes('hours')) n.hours = it.hours; }
    else if (ch.includes('type') && itemOf(n)?.type !== n.type) n.itemId = '';
    if (ch.includes('due')) { n.overdue = false; n.warned = null; } for (const k of ['requester', 'reqOwner']) if (ch.includes(k) && !(k + 'Id' in f)) n[k + 'Id'] = ''; if (ch.includes('requester')) n.reqFrom = n.requester ? '人工' : '';
    const before = plan(tasks().map(x => ({ ...x, priority: x.effectivePriority || x.priority })), cfg(), today());
    db.tasks.put(n); const show = (k, v) => k === 'itemId' ? (cfg().items.find(i => i.id === v)?.name || '无') : Array.isArray(v) ? v.join('、') || '无' : v === '' || v == null ? '无' : String(v).slice(0, 40) + (k === 'progress' ? '%' : '');
    event(n, '变更', ch.filter(k => LABEL[k]).map(k => `${LABEL[k]}：${show(k, t[k])} → ${show(k, n[k])}`).join('；') || '更新', actor, { via });
    if (ch.includes('progress') && RO(n.owner).notifyProgress && Math.abs(n.progress - (t.progress || 0)) >= 5 && who(n) && who(n) !== n.owner && who(n) !== actor.name) notify(who(n), '进度更新', n, `「${n.title}」进度 ${n.progress}%${n.due ? `，预计 ${n.due} 交付` : ''}${n.blocker ? `，目前卡在：${n.blocker}` : ''}（${n.owner}）`, { coalesce: 'prog:' + n.id, delayMs: 600e3 });
    const imp = ch.filter(k => ['owner', 'due', 'priority', ...(self ? ['startOn'] : [])].includes(k)); if (n.jumpPending && !t.jumpPending) { event(n, '申请插队', `${actor.name} 改为 P0，等批准`, actor); notify(leadOf(n.owner), '待批插队', n, `${actor.name} 把「${n.title}」改为 P0，是否插队？批准前按 ${n.effectivePriority} 排。`, { urgent: true }); }
    if (imp.length) notify([n.owner, t.owner, imp.some(k => k !== 'startOn') && RO(n.owner).notifySchedule ? who(n) : '', self ? leadOf(n.owner) : ''].filter(x => x && x !== actor.name), '任务变更', n, `「${n.title}」${imp.map(k => `${LABEL[k]} ${show(k, t[k])} → ${show(k, n[k])}`).join('，')}（${actor.name}）`);
    if (n.status === '待评估' || n.status === '新提需') { n.missing = hardMissing(n); db.tasks.put(n); if (!n.missing.length) { const ev = evaluate(n); if (!ev.excluded) { Object.assign(n, { type: ev.type, itemId: n.itemId || ev.itemId, owner: n.owner || ev.owner, requestedDue: n.requestedDue || ev.requestedDue }); return scheduleIn(n, ev, actor); } } }
    const after = refresh(); if (['priority', 'owner', 'startOn'].some(k => ch.includes(k))) shiftBumped(n, before, after, actor); return db.tasks.get(id); }); }
  const FLOW = { 已排期: ['进行中', '已交付'], 进行中: ['待验收', '已交付'], 待验收: ['已交付', '进行中'], 已交付: ['已归档', '进行中'] };   // 验收是可选的：可以直接完成，也可以提交验收
  function transition(id, to, body, actor) { return db.tx(() => {
    const t = get(id); if (!canView(t, actor)) throw new BizError('没有权限', 403); if (!STATUSES.includes(to)) throw new BizError('状态不存在');
    if (to === '已取消') { if (!isMgr(actor, t) && !(t.owner === actor.name && (RO(t.owner).execEdit || []).includes('cancel'))) throw new BizError('取消由管理层操作', 403); if (!body.reason) throw new BizError('请填写取消原因'); if (['已归档', '已取消'].includes(t.status)) throw new BizError('当前状态不能取消'); }
    else if (!(FLOW[t.status] || []).includes(to)) throw new BizError(`不能从「${t.status}」到「${to}」`);
    if (!isMgr(actor, t)) { if (t.owner !== actor.name) throw new BizError('由负责人操作', 403); if (t.status === '待验收' && to === '已交付') throw new BizError('验收由需求方或管理层确认', 403); if (t.status === '已交付' && to === '进行中') throw new BizError('退回由管理层操作', 403); }
    const n = { ...t, status: to }; if (to === '进行中') n.startedOn ||= today(); if (to === '待验收') { n.progress = 100; n.reviewTs = now(); n.stuck = false; n.blocker = ''; n.overdue = false; n.link = String(body.link || t.link || '').slice(0, 500); }
    if (to === '已交付' && t.status !== '待验收') { n.progress = 100; n.stuck = false; n.blocker = ''; n.overdue = false; n.atRisk = false; n.noReview = true; } if (to === '已交付') { n.deliveredTs = now(); n.deliveredOn = ymd(n.reviewTs || now()); n.onTime = !n.due || n.deliveredOn <= n.due; } if (to === '已取消') n.cancelReason = String(body.reason).slice(0, 200); if (to === '进行中' && t.status !== '已排期') { n.progress = Math.min(n.progress, 80); n.progressTs = now(); n.reworks = (n.reworks || 0) + 1; }
    db.tasks.put(n); event(n, '状态', `${t.status} → ${to}${body.reason ? '：' + body.reason : ''}`, actor);
    if (to === '待验收') notify(who(n), '待验收', n, `「${n.title}」已完成，请在 ${RO(n.owner).autoAcceptHours} 小时内验收，不回复按通过算。${n.link ? ' ' + n.link : ''}`);
    else if (to === '已交付') notify([n.owner, who(n)].filter(x => x && x !== actor.name), '已交付', n, t.status === '待验收' ? `「${n.title}」验收通过。` : `「${n.title}」已完成（${n.owner} 确认完成，未走验收）。${n.link ? ' ' + n.link : ''}`); else if (to === '进行中' && t.status === '已排期') notify([who(n)].filter(x => x && x !== actor.name && x !== n.owner), '已开始', n, `「${n.title}」已开始，${n.owner} 处理${n.due ? `，${n.due} 交付` : ''}。`); else if (to === '已取消') notify([n.owner, who(n)].filter(x => x !== actor.name), '已取消', n, `「${n.title}」已取消：${n.cancelReason}`); else if (to === '进行中' && t.status !== '已排期') notify([n.owner].filter(x => x !== actor.name), '退回', n, `「${n.title}」被退回：${body.reason || '请看备注'}`);
    refresh(); return db.tasks.get(id); }); }
  function jump(id, approve, reason, actor) { return db.tx(() => { const t = get(id); if (!isMgr(actor, t)) throw new BizError('插队由管理层批准', 403); if (!t.jumpPending) throw new BizError('没有待批的插队');
    if (!approve) { const it = itemOf(t), pr = it && it.priority !== 'P0' ? it.priority : 'P1', n = { ...t, jumpPending: false, priority: pr, effectivePriority: pr }; db.tasks.put(n); event(n, '插队驳回', reason || `按 ${pr} 正常排期`, actor); notify([who(t), t.owner].filter(x => x !== actor.name), '插队驳回', n, `「${t.title}」不插队，按 ${pr} 排期，交付日 ${t.due}。`); refresh(); return db.tasks.get(id); }
    const n = { ...t, jumpPending: false, jumpApproved: actor.name }, ev = evaluate(n); event(n, '批准插队', reason || '同意', actor); return scheduleIn(n, ev, actor); }); }
  function delay(id, due, reason, actor) { return db.tx(() => { const t = get(id); if (!isMgr(actor, t) && t.owner !== actor.name) throw new BizError('没有权限', 403); if (!validYmd(due) || due < today()) throw new BizError('新日期不能早于今天'); if (!String(reason || '').trim()) throw new BizError('必须填写延期原因');
    if (!OPEN.has(t.status)) throw new BizError('当前状态不需要延期');
    const n = { ...t, due, delayReason: String(reason).slice(0, 300), overdue: false, warned: null, delays: (t.delays || 0) + 1 }; db.tasks.put(n); event(n, '延期', `${t.due} → ${due}：${reason}`, actor, { from: t.due, to: due }); notify([who(t), leadOf(t.owner)].filter(x => x !== actor.name), '延期', n, `「${t.title}」延期：${t.due} → ${due}，原因：${reason}`); refresh(); return db.tasks.get(id); }); }
  function match(title, owner) { let best = null; const a = norm(title); for (const t of tasks()) { if (t.hidden || ['已取消', '已归档'].includes(t.status) || (t.status === '已交付' && now() - (t.deliveredTs || 0) > 7 * 86400e3)) continue; const s = a === norm(t.title) ? 1 : simTitle(title, t.title) + (owner && t.owner === owner ? 0.08 : owner ? -0.1 : 0); if (!best || s > best.score) best = { task: t, score: Math.min(1, s) }; } return best && best.score >= 0.5 ? best : null; }

  /** 多维表格里改过的字段：表格是数据源，跳过流转限制，但照样留痕、通知、重排 */
  function applyRemote(id, f, via = '多维表格') { return db.tx(() => { const t = get(id), actor = { name: via, role: 'system' }, { status, ...rest } = f; let n = t;
    if (status && status !== t.status) { if (!STATUSES.includes(status)) throw new BizError(`状态「${status}」不存在`); n = { ...n, status }; if (status === '待验收') { n.progress = 100; n.reviewTs = now(); n.stuck = n.overdue = false; } if (status === '已交付') { n.deliveredTs = now(); n.onTime = !n.due || today() <= n.due; } if (SCHEDULABLE.has(status)) { n.queueTs ??= now(); n.missing = []; }
      db.tasks.put(n); event(n, '状态', `${t.status} → ${status}`, actor, { via }); notify([n.owner, who(n)], '状态变更', n, `「${n.title}」${t.status} → ${status}（在多维表格修改）`); refresh(); }
    if (['待验收', '已交付', '已归档', '已取消'].includes(n.status)) delete rest.progress;
    return Object.keys(rest).length ? update(id, rest, actor, { via }) : db.tasks.get(id); }); }
  function restore(row) { return db.tx(() => { const f = clean(row); const t = { progress: 0, collaborators: [], content: '', usage: '', ts: now(), progressTs: now(), requester: '', ...(row.sys || {}), ...f, id: row.id, status: STATUSES.includes(row.status) ? row.status : '待评估' }; t.effectivePriority ||= t.priority; const no = /^BR\d+$/.test(row.id) ? +row.id.slice(2) : 0; if (no > db.kv.get('seq', 0)) db.kv.set('seq', no); db.tasks.put(t); refresh(); return t; }); }
  /** 每日规则：缺内容、卡住、预警、延期、48小时验收 */
  function dailyRules(actor = SYSTEM) { return db.tx(() => { const c = cfg(), R = c.rules, d = today(), out = { missing: 0, stuck: 0, warn: 0, overdue: 0, accepted: 0 };
    const P0 = refresh(); for (const t of tasks()) if (RO(t.owner).autoStart && !t.hidden && responsible(t.owner) && t.status === '已排期' && !t.legacy && !t.paused && (t.startOn ? t.startOn <= d : (P0.byTask[t.id]?.start || '9') <= d || !!t.due && t.due <= d)) { const n = { ...t, status: '进行中', startedOn: t.startedOn || d, autoStart: true, progressTs: now() }; db.tasks.put(n); event(n, '状态', '已排期 → 进行中（到计划日自动开始）', actor); }
    for (const t of tasks()) { if (t.hidden || !responsible(t.owner)) continue;
      if (t.status === '待评估' && t.missing?.length && now() - t.ts > RO(t.owner).remindMissingHours * 3600e3) { const before = db.outbox.get(`n:miss:${t.id}:${d}:${t.requester}`); notify(who(t), '缺内容', t, `需求「${t.title}」仍缺：${t.missing.join('、')}，补齐后才能排期。`, { key: `miss:${t.id}:${d}` }); if (!before) out.missing++; }
      if (t.status === '进行中' && !t.stuck && !t.legacy && workdaysBetween([ymd(t.progressTs || t.ts), t.autoStart && !t.progress && P0.byTask[t.id]?.start || ''].sort().at(-1), d, c.calendar) >= RO(t.owner).stuckWorkdays) { const n = { ...t, stuck: true }; db.tasks.put(n); event(n, '卡住', `进度 ${t.progress}% 已 ${RO(t.owner).stuckWorkdays} 个工作日没变`, actor); notify([t.owner, leadOf(t.owner)], '卡住', n, `「${t.title}」进度 ${t.progress}% 连续 ${RO(t.owner).stuckWorkdays} 个工作日没变，请更新进度或写明卡点。`, { key: `stuck:${t.id}:${d}` }); out.stuck++; }
      const x = db.tasks.get(t.id);
      if (OPEN.has(x.status) && x.due) { if (x.due < d) { if (!x.overdue) { const n = { ...x, overdue: true }; db.tasks.put(n); event(n, '已延期', `过了交付日 ${x.due}，需填新日期和原因`, actor); notify([who(x), leadOf(x.owner), x.owner], '已延期', n, `「${x.title}」已过交付日 ${x.due}，${x.owner} 请填写新日期和原因。`, { key: `over:${x.id}:${x.due}` }); out.overdue++; } }
        else if (x.due <= addDays(d, RO(x.owner).warnBeforeDays) && x.warned !== x.due) { db.tasks.put({ ...x, warned: x.due }); notify(x.owner, '延期预警', x, `「${x.title}」${x.due} 要交付，目前 ${x.progress}%。`, { key: `warn:${x.id}:${x.due}` }); out.warn++; } }
      if (x.status === '待验收' && now() - x.reviewTs > RO(x.owner).autoAcceptHours * 3600e3) { transition(x.id, '已交付', { reason: `${RO(x.owner).autoAcceptHours} 小时未回复，自动通过` }, SYSTEM); out.accepted++; }
    } refresh(); return out; }); }
  function claimChange(claim, actor) { const old = (claim.old || []).join('、'); return create({ title: `口径替换：${claim.name}${old ? ` ${old}` : ''} → ${claim.now}`, type: '合规与口径', itemId: cfg().items.find(i => i.name === '宣传口径更正')?.id || '', content: `替换范围：${claim.scope}\n统一为：${claim.now}`, usage: claim.scope, collaborators: members().filter(m => m.schedulable).map(m => m.name) }, actor, { trusted: actor.role === 'manager' }); }
  return { org, under, over, bossy, sees, leadOf, autoPlan, releaseHeld, mayEdit, moveRoutine, routinesOn: (n, d) => routinesOn(cfg(), n, d), oldProjects, fillRequester, replan, proposals, applyProposals, who, quiet, responsible, fullView, me, local, planPending, applyRemote, restore, create, update, transition, jump, delay, evaluate, refresh, match, dailyRules, claimChange, event, notify, canView, isMgr, get, tasks, members, member, lead, today, now, cfg, missing, involved, checkContent: (x) => checkContent(x, cfg()), plan: () => plan(tasks().map(t => ({ ...t, priority: t.effectivePriority || t.priority })), cfg(), today()) };
}
import { similarity as simTitle } from './classify.mjs';
