// 从 SOP HTML 生成种子数据。用法: node scripts/build-seed.mjs <SOP.html>
import { counts } from '../server/engine/classify.mjs';
import fs from 'node:fs'; import vm from 'node:vm';
const html = fs.readFileSync(process.argv[2], 'utf8');
const js = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n');
const grab = (n) => {                       // 只取字面量，空上下文求值
  const i = js.indexOf(`const ${n} = `) + `const ${n} = `.length;
  let d = 0, q = '', j = i;
  for (; j < js.length; j++) { const c = js[j];
    if (q) { if (c === '\\') j++; else if (c === q) q = ''; continue; }
    if (c === '"' || c === "'" || c === '`') { q = c; continue; }
    if ('[{'.includes(c)) d++; if (']}'.includes(c) && --d === 0) { j++; break; } }
  return JSON.parse(JSON.stringify(vm.runInNewContext('(' + js.slice(i, j) + ')', {}, { timeout: 1000 })));
};
const DATA = grab('DATA'), TYPE_DEF = grab('TYPE_DEF'), STD = grab('STD'), COLORS = grab('COLORS');
// 工时（小时，按每人每天可排6小时）、提前天数、关键词：SOP 只给了周期，这里给初值，界面可改
const X = {
 '投放计划新建（聚光、乘风、千帆）':[3,0,'新建计划 建计划 计划新建 投放计划 上计划'],
 '出价、人群日常调整':[1,0,'出价 调价 人群 定向 预算调整 上调 下调'],
 '投放异常处理':[2,0,'投放异常 消耗为0 没消耗 成本翻倍 跑不动'],
 '流量复盘会':[2,0,'流量复盘 复盘会'],
 '流量月度复盘报告':[6,0,'月度复盘 流量月报 月度数据报告'],
 '线索分配和画像补齐':[1,0,'线索 画像 留资 分配名单'],
 '选题会':[1,0,'选题'],
 '笔记文案':[6,0,'笔记文案 文案 城市来信 100问 公众号 推文'],
 '笔记发布':[0.5,0,'笔记发布 发布笔记 发笔记 发布小红书'],
 '矩阵号批量内容':[6,0,'矩阵号 矩阵 员工号 批量'],
 '视频脚本':[12,0,'脚本 分镜'],
 '视频拍摄':[12,0,'拍摄 出镜 采买'],
 '视频剪辑':[12,0,'剪辑 粗剪 精剪 字幕 成片'],
 '工厂端素材（工厂）':[6,0,'工厂 工厂端 工厂素材'],
 '三方创意、广告公司':[3,0,'广告公司 三方创意 提案'],
 '达人招募筛选':[6,0,'达人招募 招募 筛选达人'],
 '寄样':[1,0,'寄样 寄品 单号'],
 '审稿发布':[1,0,'审稿 达人稿件 达人发布 催稿'],
 '商品上架':[6,0,'上架 开通店铺 链接上线'],
 '主图、详情页':[24,0,'主图 详情页 头图 卖点图'],
 '第三方代运营对接':[2,0,'代运营'],
 '节日节气海报':[6,3,'节气 节日 海报 大雪 小雪 冬至 立冬 圣诞 元旦 春节 小寒 大寒'],
 '政策海报':[3,0,'政策海报 接龙海报 价格海报'],
 '合伙人和销售物料、PPT':[6,0,'PPT 合伙人 销售物料 折页 名片 易拉宝'],
 '包装和产品渲染':[24,0,'渲染 包装 效果图 建模'],
 '临时急件':[4,0,'急件 紧急设计 加急'],
 '活动物料设计和制作':[15,7,'沙龙 展会 摊位 网球场 活动物料 背景板 手举牌 展架'],
 '营销方案、提报':[24,0,'营销方案 提报 策划案 推广方案 活动方案'],
 '宣传口径更正':[6,0,'口径 面积 全量替换'],
 '违禁词整改':[4,0,'违禁词 违规 整改 极限词'],
 '商品下架':[2,0,'下架'],
 '素材上传归档':[1,0,'素材上传 归档 素材库 素材整理'],
 '技术提需（看板、系统）':[6,0,'技术提需 看板 系统优化 后台 需求文档 OKR'],
 '工具试用':[6,0,'试用 WorkBuddy 可灵 模力漫 AI工具 智能体 工作流'],
 '周会排优先级':[1,0,'周会'],
 '月度设计需求会':[2,0,'设计需求会 设计排期会'],
};
const missing = STD.filter(r => !X[r[1]]).map(r => r[1]); if (missing.length) throw Error('缺少工时: ' + missing);
const DESIGN = new Set(['设计出品', '线下活动物料']);
const types = Object.entries(TYPE_DEF).filter(([n]) => n !== '合规风险').map(([name, d]) => ({
  name, color: COLORS[name], scope: d.scope, owner: d.owner, collaborators: d.co.split('、').filter(x => ['林子涵','苏雨晴','许嘉怡'].includes(x)), freq: d.freq, enabled: true }));
const items = STD.map((r, i) => { const [h, lead, kw] = X[r[1]];
  return { id: 'W' + String(i + 1).padStart(2, '0'), type: r[0], name: r[1], priority: r[2], owner: r[3], stdText: r[4], hours: h, leadDays: lead,
    flow: r[5], acceptance: r[6], keywords: kw.split(' '), needsContent: DESIGN.has(r[0]) || r[1] === '主图、详情页', enabled: true }; });
fs.writeFileSync(new URL('../seed/standards.json', import.meta.url), JSON.stringify({ types, items }, null, 1));
const hist = DATA.items.filter(i => i.c !== '合规风险').map(i => [i.t, i.c]);
fs.writeFileSync(new URL('../seed/history.json', import.meta.url), JSON.stringify(hist));
fs.writeFileSync(new URL('../seed/model.json', import.meta.url), JSON.stringify(counts(hist)));   // 安装包只带统计，不带日报原文
console.log({ types: types.length, items: items.length, history: hist.length, keys: Object.keys(DATA) , kinds:[...new Set(DATA.items.map(i=>i.k))], other: DATA.items.filter(i=>i.c==='其他协同').length});
