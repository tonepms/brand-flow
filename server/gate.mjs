// 识别门槛：① 来源在 7 天内 ② 是明确的需求或事项 ③ 和部门人员职责有关。任一不满足都不进待确认
// 「部门职责」完全来自配置，不写死：工作类型、工作标准、人员主责、日常
import { classify, norm } from './engine/classify.mjs'; import { lexHits } from './engine/lexicon.mjs';
export const MAX_DAYS = 7;
export const tooOld = (ts, now = Date.now()) => !ts || now - ts > MAX_DAYS * 86400e3;
export const CHAT = /^(收到|好的?|好滴|ok|嗯+|谢谢|辛苦(了|大家)?|了解|明白|可以|行|没问题|早|大家好|恭喜|哈+|在吗|\+1|赞)[!！。~,，\s👌👍🙏]*$/iu;
const QUESTION = /(吗|呢|么|吧)[?？]?$|[?？]$|^(为什么|怎么|谁|哪|什么时候|有没有|是不是|能不能)/;
// 通用动作词，不分部门
export const ACT = /(做|出|改|写|发|拍|剪|设计|制作|提供|整理|准备|更新|替换|更正|统一|上架|下架|上传|归档|投放|调|新建|建|招|筛选|寄|审|催|渲染|排版|修|优化|补|跟进|对接|安排|落地|策划|复盘|发布|完成|交|确认|处理|统计|输出|汇总|配|搭|测试|试用|下单|买|采购|分配|核对|检查|印|拟|提报|开|定稿|付|报|办|打通|接入|算|盘点|订|约|续签|签|收|查|退|换|装|培训|通知|组织|编|审批|申报|结算|结账|对账|入账|提交|落实|梳理|需要|要)/;
// 生活琐事：除非正好是这个部门的本职（出现在部门词表里），否则不收
const OUT = /(报销|请假|打车|快递|外卖|点餐|聚餐|团建|生日|工资|社保|考勤|打卡|调薪|入职|离职|面试|招聘|停车|门禁|会议室|空调|体检|发票|红包)/g;
const NEGATED = /(不用|不要|无需|不需要|取消|先不)(再)?(做|办|搞|出|改|写|发|设计|采购|弄|建|开)/;
/** 某人的职责：人员表的主责 + 主责/协作的工作类型 + 负责的工作项 + 日常 */
export function dutyOf(name, cfg, members) {
  const m = members.find(x => x.name === name), types = cfg.types.filter(t => t.enabled && (t.owner === name || (t.collaborators || []).includes(name))).map(t => t.name), items = cfg.items.filter(i => i.enabled && i.owner === name), rts = (cfg.routines || []).filter(r => r.enabled && r.owners.includes(name)).map(r => r.title);
  const words = [...String(m?.duty || '').split(/[、,，;；\s/]+/).map(w => w.replace(/[（(].*$/, '')), ...rts].filter(w => w.length >= 2); return { types: [...new Set([...types, ...items.map(i => i.type)])], words };
}
/** → {ok, reason, note} ；it={action,title,quote,owner,type,by}，matched=已对应到任务 */
export function relevant(it, cfg, members, matched) {
  const title = String(it.title || '').trim(), text = `${title} ${it.quote || ''}`, n = norm(title), ai = !!it.byAI, staff = members.filter(m => m.schedulable && !m.disabled).map(m => m.name);
  if (n.length < 3) return { ok: false, reason: '内容太短，不是明确事项' };
  if (CHAT.test(title)) return { ok: false, reason: '闲聊或回复' };
  if (matched) return { ok: true, note: '对应已有任务' };                       // 已有任务的进度、完成、改期
  if (['cancel', 'due'].includes(it.action)) return { ok: false, reason: '改期或取消，但对不上任何任务' };
  if (QUESTION.test(title) && !ai && !(it.due && ACT.test(title))) return { ok: false, reason: '是提问，不是需求' };
  if (it.action === 'create' && NEGATED.test(title)) return { ok: false, reason: '是不做某事，不是新需求' };
  const c = classify(text.slice(0, 400), cfg, null, { owner: it.owner || '' }), lex = lexHits(text.slice(0, 400), cfg), kw = (c.hit || []).find(h => h.length >= 2 && text.toLowerCase().includes(h.toLowerCase())), ownerOk = it.owner && staff.includes(it.owner), duty = ownerOk ? dutyOf(it.owner, cfg, members) : null;
  const mine = [...lex.words, ...cfg.items.flatMap(i => i.enabled ? i.keywords : []), ...members.flatMap(m => dutyOf(m.name, cfg, members).words)], out = (text.match(OUT) || []).filter(w => !mine.some(x => x.includes(w) || w.includes(x) && x.length >= 2));
  const typed0 = it.type && cfg.types.some(t => t.enabled && t.name === it.type), sure = ai && typed0 && it.confidence >= 0.6 && ownerOk && duty.types.includes(it.type);
  if (out.length && !kw && !sure && !(ownerOk && duty.words.some(w => text.includes(w)))) return { ok: false, reason: '行政或个人事务，不属于部门职责' };
  const types = new Set(cfg.types.filter(t => t.enabled).map(t => t.name)), typed = it.type && types.has(it.type) ? it.type : '', lexW = lex.words[0] || '', byHist = c.prob >= 0.75 && c.coverage >= 0.6, byDuty = !!duty && duty.words.some(w => text.includes(w)), lexT = lexW && (typed ? lex.score[typed] > 0.25 : true);
  if (it.action === 'create' && !sure && !it.plan && !ACT.test(text)) return { ok: false, reason: '没有说清要做什么' };
  // AI 已对应到类型且正好是负责人的职责 → 认；否则要有词表、历史或职责的依据
  const aiDuty = ai && typed && it.confidence >= 0.6 && (ownerOk ? duty.types.includes(typed) : true);
  if (!(kw || byHist || byDuty || lexT || aiDuty || (typed && c.prob >= 0.4))) return { ok: false, reason: '和部门工作类型、人员职责对不上' };
  const type = typed || c.type, t = cfg.types.find(x => x.name === type), item = c.item, who = [it.owner, item?.owner, t?.owner, ...(t?.collaborators || [])].filter(x => staff.includes(x));
  if (!who.length) return { ok: false, reason: '没有对应到部门人员' };
  const note = ownerOk && duty && !duty.types.includes(type) && !byDuty ? `「${type}」不在${it.owner}的职责里，通常由${[item?.owner, t?.owner].find(x => staff.includes(x)) || '其他人'}负责` : '';
  return { ok: true, note, by: kw ? `关键词「${kw}」` : byDuty ? `${it.owner} 的主责` : lexT ? `部门职责词「${lexW}」` : byHist ? `和历史「${type}」相似` : `AI 判断属于「${type}」` };
}
/** AI 给的原文片段必须真的在原文里，防止编造 */
export const quoted = (quote, text) => { const q = norm(quote); return q.length >= 4 && norm(text).includes(q.slice(0, 60)); };
