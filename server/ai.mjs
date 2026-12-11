// AI 供应商可自行接入：OpenAI 兼容 或 Anthropic，支持自定义地址/模型/请求头，按顺序故障切换
export const PRESETS = [
  { name: 'DeepSeek', kind: 'openai', baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash' }, { name: 'Kimi（月之暗面）', kind: 'openai', baseUrl: 'https://api.moonshot.cn/v1' },
  { name: '通义千问', kind: 'openai', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1' }, { name: '豆包（火山方舟）', kind: 'openai', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3' },
  { name: '智谱', kind: 'openai', baseUrl: 'https://open.bigmodel.cn/api/paas/v4' }, { name: 'OpenAI', kind: 'openai', baseUrl: 'https://api.openai.com/v1' }, { name: 'Claude', kind: 'anthropic', baseUrl: 'https://api.anthropic.com' },
  { name: '自定义（OpenAI 兼容）', kind: 'openai', baseUrl: '' }, { name: '自定义（Anthropic 兼容）', kind: 'anthropic', baseUrl: '' }];
// 粘贴时常带上「API：」「Bearer」、引号、空格、全角字符
export const cleanKey = (s) => String(s || '').replace(/[\s 　​-‍﻿"'“”‘’`]/g, '').replace(/^bearer/i, '').replace(/^(api[-_]?key|apikey|api|key|密钥)[:：=]/i, '').replace(/[;；,，。]+$/, '');
export function makeAI(db, vault, { fetchImpl = fetch } = {}) {
  async function chat(p, system, user, ms = 0) {
    const key = vault.open(p.keyEnc); if (!key) throw new Error(`${p.name} 还没有填 API Key`); const extra = p.headers || {}, base = p.baseUrl.replace(/\/+$/, ''); let url, headers, body;
    if (p.kind === 'anthropic') { url = base + '/v1/messages'; headers = { 'x-api-key': key, 'anthropic-version': '2023-06-01' }; body = { model: p.model, max_tokens: 8000, system, messages: [{ role: 'user', content: user }] }; }
    else { url = base + '/chat/completions'; headers = { authorization: 'Bearer ' + key }; body = { model: p.model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }], ...(p.jsonMode === false ? {} : { response_format: { type: 'json_object' } }) }; }
    const r = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers, ...extra }, body: JSON.stringify(body), signal: AbortSignal.timeout(Math.max(ms, p.timeout || 90000)) });
    const txt = await r.text(); if (!r.ok) throw new Error(`${p.name} HTTP ${r.status}：${txt.slice(0, 160).replaceAll(key || '\0', '***')}`); const j = JSON.parse(txt);
    return p.kind === 'anthropic' ? (j.content || []).filter(x => x.type === 'text').map(x => x.text).join('') : j.choices?.[0]?.message?.content || '';
  }
  /** 供应商支持哪些模型 */
  async function models(p) { const key = vault.open(p.keyEnc); if (!key) throw new Error('请先填 API Key'); const base = p.baseUrl.replace(/\/+$/, ''), an = p.kind === 'anthropic'; const r = await fetchImpl(base + (an ? '/v1/models' : '/models'), { headers: { ...(an ? { 'x-api-key': key, 'anthropic-version': '2023-06-01' } : { authorization: 'Bearer ' + key }), ...(p.headers || {}) }, signal: AbortSignal.timeout(10000) }); if (!r.ok) throw new Error('读取模型列表失败 HTTP ' + r.status); const j = await r.json(); return (Array.isArray(j.data) ? j.data : []).map(x => String(x?.id || '')).filter(Boolean).slice(0, 200); }
  // 列表完整的官方接口：保存时核对模型名，大小写自动改正，写错就直接说有哪些
  const FULL = /(^|\.)(deepseek\.com|moonshot\.cn|openai\.com|anthropic\.com)$/;
  async function fixModel(p) { try { if (!FULL.test(new URL(p.baseUrl).hostname) || !p.keyEnc) return {}; const l = await models(p); if (!l.length || l.includes(p.model)) return {}; const k = (s) => s.toLowerCase().replace(/[\s_]/g, '-'), s = l.filter(x => k(x) === k(p.model)); return s.length === 1 ? { model: s[0] } : { error: `${p.name} 没有「${p.model}」这个模型，可用：${l.slice(0, 8).join('、')}` }; } catch { return {}; } }
  const explain = (p, e) => { const m = e.match(/supported API model names are ([^"\\]+?),? but you passed/); return m ? `${p.name} 的模型名「${p.model}」不对，可用：${m[1].trim()}。到 设置 → AI 改「模型名」` : /HTTP 401/.test(e) ? `${p.name} 的 API Key 无效，到 设置 → AI 重新填写` : /HTTP 402/.test(e) ? `${p.name} 余额不足，请充值` : e; };
  const parse = (s) => { const t = String(s).replace(/```(?:json)?/g, ''), i = t.indexOf('{'), k = t.lastIndexOf('}'); if (i < 0) throw new Error('模型没有返回 JSON'); return JSON.parse(t.slice(i, k + 1)); };
  const list = () => db.providers.all().filter(p => p.enabled).sort((a, b) => (a.order ?? 9) - (b.order ?? 9));
  async function json(system, user, { ms = 0 } = {}) { const errs = []; for (const p of list()) { try { const o = parse(await chat(p, system, user, ms)); return { data: o, provider: p.name }; } catch (e) { errs.push(explain(p, e.message)); } } throw new Error(errs.join('；') || '没有启用的 AI 供应商'); }
  async function test(id) { const p = db.providers.get(id); const t = Date.now(); try { const o = parse(await chat(p, '只输出 JSON。', '输出 {"ok":true}')); const r = { ok: !!o.ok, ms: Date.now() - t }; db.providers.put({ ...p, tested: r }); return r; } catch (e) { const r = { ok: false, error: explain(p, e.message).slice(0, 300) }; db.providers.put({ ...p, tested: r }); return r; } }
  return { json, test, models, fixModel, ready: () => db.config().ai.enabled && list().length > 0 };
}
