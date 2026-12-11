// 分类 = 关键词规则（可配置）+ 近3个月日报训练的朴素贝叶斯（字二元组）
import fs from 'node:fs';
import { parseDate, addDays } from './cal.mjs'; import { lexHits } from './lexicon.mjs';
export const norm = (s) => String(s || '').toLowerCase().replace(/[\s　，。、；：,.;:!！?？"“”'‘’()（）【】\[\]<>《》—\-_/\\|~·*#@]+/g, '');
export const grams = (s) => { const t = norm(s); const o = []; for (let i = 0; i < t.length - 1; i++) o.push(t.slice(i, i + 2)); if (t.length === 1) o.push(t); return o; };
export function counts(samples) { const cls = {}; for (const [t, c] of samples) { const k = (cls[c] ||= { n: 0, f: {} }); k.n++; for (const g of grams(t)) k.f[g] = (k.f[g] || 0) + 1; } return cls; }
export function fromCounts(cls) {
  const vocab = new Set(Object.values(cls).flatMap(k => Object.keys(k.f))), N = Object.values(cls).reduce((a, k) => a + k.n, 0), V = vocab.size, A = 0.3; const tot = Object.fromEntries(Object.entries(cls).map(([c, k]) => [c, Object.values(k.f).reduce((a, b) => a + b, 0)]));
  const fn = (text) => { const gs = grams(text).filter(g => vocab.has(g)); if (!gs.length) return [];
    const sc = Object.entries(cls).map(([c, k]) => [c, Math.log(k.n / N) + gs.reduce((s, g) => s + Math.log(((k.f[g] || 0) + A) / (tot[c] + A * V)), 0)]);
    const mx = Math.max(...sc.map(x => x[1])), ex = sc.map(([c, s]) => [c, Math.exp(s - mx)]), z = ex.reduce((a, b) => a + b[1], 0);
    return ex.map(([c, p]) => [c, p / z]).sort((a, b) => b[1] - a[1]); };
  fn.coverage = (text) => { const g = grams(text); return g.length ? g.filter(x => vocab.has(x)).length / g.length : 0; };
  return fn;
}
export const train = (samples) => fromCounts(counts(samples));
// 历史模型只在工作类型大多对得上时才用；换了部门、类型全不同就不掺进来
const usable = (cfg, cls) => { const t = cfg.types.filter(x => x.enabled); return t.length && t.filter(x => cls[x.name]).length / t.length >= 0.5; }; const raw = () => { if (!rawM) try { rawM = JSON.parse(fs.readFileSync(new URL('../../seed/model.json', import.meta.url), 'utf8')); } catch { rawM = {}; } return rawM; }; let rawM; const NONE = Object.assign(() => [], { coverage: () => 0 });
let nb; const model = () => (nb ||= fromCounts(raw()));
/** 返回 {type,item,priority,confidence,reasons,excluded} */
export function classify(text, cfg, predict = null, { owner = '' } = {}) {
  predict ||= usable(cfg, raw()) ? model() : NONE;
  const t = String(text || ''), low = t.toLowerCase(), reasons = [];
  const ex = cfg.rules.excludeWords.find(w => w && low.includes(w.toLowerCase()));
  if (ex) return { excluded: true, confidence: 1, reasons: [`命中不纳入排期的词「${ex}」`] };
  const types = cfg.types.filter(x => x.enabled), prob = Object.fromEntries(predict(t)), score = {}, best = {};
  for (const ty of types) score[ty.name] = (prob[ty.name] || 0) * 1.2;   // 低于关键词分，保证配置优先于历史模型
  const lx = lexHits(t, cfg), lw = predict === NONE ? 1 : 0.6; for (const k in lx.score) if (k in score) score[k] += lx.score[k] * lw;   // 工作类型「包含哪些事」里的词
  if (owner) for (const ty of types) if (score[ty.name] > 0) score[ty.name] += ty.owner === owner ? 0.35 : (ty.collaborators || []).includes(owner) ? 0.12 : 0;   // 指定了负责人时，优先本人主责
  for (const it of cfg.items) { if (!it.enabled || !(it.type in score)) continue;
    const hit = it.keywords.filter(k => k && low.includes(k.toLowerCase())); if (!hit.length) continue;
    const s = 0.6 + Math.max(...hit.map(h => h.length)) * 0.22 + (hit.length - 1) * 0.15 + (it.priority === 'P0' ? 3 : 0);   // P0 词（下架、违禁词等）优先，宁可多报给负责人批
    if (!best[it.type] || s > best[it.type].s) best[it.type] = { s, it, hit }; }
  for (const k in best) score[k] += best[k].s;
  const rank = Object.entries(score).sort((a, b) => b[1] - a[1]); const [type, s1] = rank[0] || ['', 0], s2 = rank[1]?.[1] || 0;
  if (!s1) return { type: '', item: null, priority: cfg.rules.urgentWords.some(w => t.includes(w)) ? 'P0' : 'P2', urgent: cfg.rules.urgentWords.some(w => t.includes(w)), confidence: 0, reasons: ['没有匹配到任何类型'], hit: [], lex: [], prob: 0, coverage: 0 };
  let item = best[type]?.it;
  if (best[type]) reasons.push(`关键词「${best[type].hit.join('、')}」→ ${item.name}`);
  if (!best[type] && lx.score[type] && lx.words.length) reasons.push(`提到「${lx.words.slice(0, 3).join('、')}」→ ${type}`);
  if (prob[type] > 0.3) reasons.push(`和历史日报的「${type}」相似 ${Math.round(prob[type] * 100)}%`);
  // 没命中具体工作项就留空，不猜（猜错会把下架当上架）
  let confidence = Math.min(0.97, (s1 - s2) / s1 * 0.7 + Math.min(1, s1 / 2.4) * 0.3); if (!best[type]) confidence *= 0.85;
  let priority = item?.priority || 'P2';
  const urgent = cfg.rules.urgentWords.find(w => t.includes(w));
  if (urgent && priority !== 'P0') { priority = 'P0'; reasons.push(`含「${urgent}」，按急件判 P0`); }
  return { type, item: item || null, priority, urgent: !!urgent, confidence: +confidence.toFixed(2), reasons, hit: best[type]?.hit || [], lex: lx.score[type] ? lx.words : [], prob: prob[type] || 0, coverage: predict.coverage ? predict.coverage(t) : 0 };
}
/** 要求交付日：明确日期 > 节日日期前推 */
export function inferDue(text, item, base, cfg) {
  const d = parseDate(text, base, cfg.calendar); if (d) return { due: d, why: '原文日期' };
  if (item?.leadDays) { const f = cfg.festivals.find(x => x.date >= base && text.includes(x.name)); if (f) return { due: addDays(f.date, -item.leadDays), why: `${f.name} ${f.date} 前 ${item.leadDays} 天` }; }
  return { due: null, why: '' };
}
export function isBlockedText(t, cfg) { return cfg.rules.blockWords.some(w => t.includes(w)) || /(^|[，,；;、\s])(还在|在|需)?等(?!等)[^，。；;\s]{2,14}/.test(t) && !/等等/.test(t) || /等[^，。；、\s等]{0,8}(确认|定稿|文案|报|回复|提供|反馈|素材|材质|内容|审核|审批|盖章|寄)/.test(t); }
export function checkContent(text, cfg) {
  const out = []; for (const c of cfg.claims) for (const o of c.old || []) if (o && text.includes(o)) out.push({ kind: '旧口径', word: o, fix: c.now });
  for (const w of cfg.bannedWords) if (w && text.includes(w)) out.push({ kind: '违禁词', word: w, fix: '删除或改写' }); return out;
}
export function similarity(a, b) { const x = new Set(grams(a)), y = new Set(grams(b)); if (!x.size || !y.size) return 0; let n = 0; for (const g of x) if (y.has(g)) n++; return Math.max(2 * n / (x.size + y.size), Math.min(x.size, y.size) >= 4 ? 0.9 * n / Math.min(x.size, y.size) : 0); }
