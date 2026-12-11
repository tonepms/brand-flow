// 把本机 lark-cli 配成默认连接（只写本地配置；采集/同步/通知开关不动）
import { createHub } from '../server/index.mjs';
const hub = createHub({ jobs: false }), { db, feishu } = hub;
let c = db.connections.all().find(x => x.kind === 'cli' && !x.owner) || db.connections.put({ id: 'k-larkcli', ts: Date.now(), owner: '', kind: 'cli', name: '本机 lark-cli', domain: 'feishu', larkBin: '', profile: '' });
const t = await feishu.test(c.id); console.log('身份', { bot: t.bot, user: t.user, name: t.userName, error: t.error });
const raw = db.kv.get('config', {}), cur = db.config().feishu; raw.feishu = { ...(raw.feishu || {}), use: Object.fromEntries(Object.keys(cur.use).map(k => [k, { conn: c.id, as: k === 'send' ? 'bot' : 'user' }])) }; db.setConfig(raw);
const f = db.config().feishu; console.log('开关', { collect: f.collect, base: f.base.mode, notify: f.notify, ai: db.config().ai.enabled });
for (const as of ['user', 'bot']) { try { const l = await feishu.chats(c.id, as); console.log(as, '可见群数', l.length); for (const g of l.filter(g => /品牌|营销|管理者/.test(g.name || ''))) { console.log(' ', g.name, g.id.slice(0, 8) + '…'); if (as === 'user') try { const m = await feishu.chatMembers(c.id, as, g.id); const names = new Set(m.map(x => x.name)); console.log('    成员', m.length, '，含', hub.svc.members().map(x => x.name).filter(n => names.has(n)).join('、') || '无'); } catch (e) { console.log('    成员读取失败', e.message); } } } catch (e) { console.log(as, '群列表失败', e.message); } }
hub.close();
