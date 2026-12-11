// 组织架构：从飞书通讯录读部门、人员、直属上级。只读，不改飞书。
// 试点时只收「指定的人 + 他们的所有下级」，其余人不进应用
import crypto from 'node:crypto';
const hash = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 12);
export function makeOrg(db, svc, feishu) {
  const conn = () => { const u = db.config().feishu.use.send; if (!u?.conn) throw new Error('还没有接入公司飞书应用'); return u.conn; };
  const call = (p, params) => feishu.call(conn(), 'bot', 'GET', p, { params });
  const why = (e) => /40004|no dept authority|99991672|permission|scope/i.test(e.message) ? new Error('飞书应用还不能读组织架构：请管理员在开放平台开通应用身份权限「contact:department.base:readonly」「contact:user.base:readonly」「contact:user.department:readonly」「contact:user.employee:readonly」，把「通讯录权限范围」设为全部成员，并发布应用') : e;
  /** 读全公司：部门树 + 每个部门的人 */
  async function read() {
    const depts = [{ id: '0', name: '公司', parent: '' }];
    try { const r = await feishu.pages(t => call('/open-apis/contact/v3/departments/0/children', { department_id_type: 'open_department_id', fetch_child: true, page_size: 50, page_token: t }), { max: 60 }); for (const d of r.items) depts.push({ id: d.open_department_id, name: d.name, parent: d.parent_department_id || '0', leader: d.leader_user_id || '' }); } catch (e) { throw why(e); }
    const users = new Map();
    for (const d of depts) { let r; try { r = await feishu.pages(t => call('/open-apis/contact/v3/users/find_by_department', { department_id: d.id, department_id_type: 'open_department_id', user_id_type: 'open_id', page_size: 50, page_token: t }), { max: 40 }); } catch (e) { if (d.id === '0') continue; throw why(e); }
      for (const u of r.items) if (u.open_id && !users.has(u.open_id)) users.set(u.open_id, { openId: u.open_id, unionId: u.union_id || '', name: u.name || '', leaderId: u.leader_user_id || '', dept: d.id, title: u.job_title || '', gone: !!(u.status?.is_resigned) }); }
    const name = Object.fromEntries([...users.values()].map(u => [u.openId, u.name])), dn = Object.fromEntries(depts.map(d => [d.id, d.name]));
    // 没填直属上级的人，用所在部门的负责人兜底（负责人本人除外）
    const dl = Object.fromEntries(depts.map(d => [d.id, d.leader]));
    return [...users.values()].map(u => ({ ...u, leader: name[u.leaderId] || (dl[u.dept] && dl[u.dept] !== u.openId ? name[dl[u.dept]] || '' : ''), deptName: dn[u.dept] || '' }));
  }
  /** roots=试点的人；返回预览，apply=true 才写入 */
  async function sync({ roots = [], apply = false, people } = {}) {
    const all = (people || await me.read()).filter(u => u.name && !u.gone), dup = new Set(all.map(u => u.name).filter((n, i, a) => a.indexOf(n) !== i));
    const kids = {}; for (const u of all) if (u.leader) (kids[u.leader] ||= []).push(u.name);
    const want = new Set(), miss = roots.filter(n => !all.some(u => u.name === n)); for (const r of roots) { const st = [r]; while (st.length) { const x = st.pop(); if (want.has(x)) continue; want.add(x); st.push(...(kids[x] || [])); } }
    const ms = db.members.all(), byU = (u) => ms.find(m => u.unionId && m.unionId === u.unionId) || ms.find(m => m.name === u.name && m.role !== 'requester') || ms.find(m => m.name === u.name);
    const add = [], change = [], skip = [...dup].map(n => `${n}（同名多人，请手工处理）`);
    for (const u of all) { if (!want.has(u.name) && !ms.some(m => m.name === u.name && m.role !== 'requester')) continue; if (dup.has(u.name)) continue; const m = byU(u), leader = u.leader && (want.has(u.leader) || ms.some(x => x.name === u.leader)) ? u.leader : '';
      if (!m) { add.push({ id: 'o' + hash(u.unionId || u.openId), ts: Date.now(), name: u.name, role: 'executor', admin: false, schedulable: true, duty: u.title, dept: u.deptName, leader, unionId: u.unionId, org: true }); continue; }
      const n = { ...m, dept: u.deptName || m.dept || '', leader, unionId: m.unionId || u.unionId, role: m.role === 'requester' ? 'executor' : m.role, schedulable: m.role === 'requester' ? true : m.schedulable, disabled: false, org: true }; if (m.role === 'requester' || n.dept !== (m.dept || '') || n.leader !== (m.leader || '') || n.unionId !== m.unionId) change.push(n); }
    const out = { add: add.map(x => ({ name: x.name, dept: x.dept, leader: x.leader })), change: change.map(x => ({ name: x.name, dept: x.dept, leader: x.leader })), miss, skip, total: want.size };
    if (apply) db.tx(() => { for (const x of [...add, ...change]) db.members.put(x); svc.event(null, '人员', `从飞书同步组织架构：新增 ${add.length} 人，更新 ${change.length} 人`, { name: svc.me() || '管理员' }); });
    return out;
  }
  const me = { read, sync }; return me;
}
