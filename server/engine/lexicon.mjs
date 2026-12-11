// 部门词表：全部来自当前配置（工作类型、工作标准、日常、人员职责），换部门不用改代码
import { norm } from './classify.mjs';
// 各部门都会出现、没有区分度的词
const STOP = new Set('工作 内容 数据 整理 管理 对接 更新 制作 完成 处理 安排 确认 跟进 输出 提供 准备 统计 审核 分析 报告 方案 计划 规划 执行 日常 部门 公司 相关 项目 任务 需求 时间 负责 支持 配合 调整 优化 修改 发布 资料 文件 会议 流程 系统 使用 其他 各类 平台 问题 信息 人员 沟通 协调 申请 组织 活动 新建 建设 开通 服务 评估 管控 落地 汇总 复盘 客户 产品 市场 运营 销售 业务 团队 员工'.split(' '));
const parts = (s) => String(s || '').split(/[、，,；;。\/（）()\s：:]+|(?<=[一-龥]{2})[和与及](?=[一-龥]{2})/).map(x => x.trim()).filter(x => norm(x).length >= 2);
const cache = new WeakMap();
export function lexicon(cfg) {
  const key = cfg.types; let hit = cache.get(key); if (hit && hit.items === cfg.items) return hit; const types = cfg.types.filter(t => t.enabled), full = [], bi = new Map();
  for (const t of types) { const ph = new Set([...parts(t.name), ...parts(t.scope)]); for (const i of cfg.items) if (i.enabled && i.type === t.name) for (const p of parts(i.name)) ph.add(p);
    for (const p of ph) { const w = norm(p); if (w.length >= 2 && !STOP.has(w)) full.push([w, t.name]); for (let i = 0; i + 2 <= w.length; i++) { const g = w.slice(i, i + 2); if (/^[一-龥]{2}$/.test(g) && !STOP.has(g)) { if (!bi.has(g)) bi.set(g, new Set()); bi.get(g).add(t.name); } } } }
  hit = { items: cfg.items, full, bi }; cache.set(key, hit); return hit;
}
/** 文本命中了哪些部门词 → {score:{类型:分}, words:[最能说明问题的词]} */
export function lexHits(text, cfg) {
  const L = lexicon(cfg), n = norm(text), score = {}, words = [], seen = new Set();
  for (const [w, t] of L.full) if (n.includes(w)) { score[t] = (score[t] || 0) + 0.35 + Math.min(6, w.length) * 0.16; words.push(w); for (let i = 0; i + 2 <= w.length; i++) seen.add(w.slice(i, i + 2) + t); }
  for (let i = 0; i + 2 <= n.length; i++) { const g = n.slice(i, i + 2), ts = L.bi.get(g); if (!ts) continue; for (const t of ts) if (!seen.has(g + t)) { seen.add(g + t); score[t] = (score[t] || 0) + 0.3 / ts.size; } if (ts.size <= Math.max(2, cfg.types.length / 4) && !words.includes(g)) words.push(g); }
  for (const k in score) score[k] = Math.min(1.5, score[k]); return { score, words: [...new Set(words)].sort((a, b) => b.length - a.length) };
}
