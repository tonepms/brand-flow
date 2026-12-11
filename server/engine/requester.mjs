// 需求方自动识别：提需人列 > 文字里写明 > 提到已知的提需人 > 提到部门。建记录的人多半只是录入，不算需求方；认不出就留给人工
const PAT = /(?:需求方|提需人|需求人|提出人|对接人)\s*[:：]\s*([一-龥A-Za-z·]{2,12})/, DEPT = /(销售|市场|客服|电商|财务|人事|行政|生产|工厂|运营|产品|技术|渠道|会员|研发|采购)(部门|部|中心|团队|组)/;
export function detectRequester({ title = '', content = '', extra = {}, owner = '' }, { known = [], staff = [] } = {}) {
  const ok = (n) => n && n !== owner && !staff.includes(n) ? n : '', col = String(extra['提需人'] || '').split('、')[0].trim(); if (col && col !== owner) return { name: col, from: '提需人列' };
  const text = `${title}\n${content}`, m = text.match(PAT); if (m && ok(m[1])) return { name: m[1], from: '文字注明' };
  const k = [...known].sort((a, b) => b.length - a.length).find(n => n.length >= 2 && n !== owner && !staff.includes(n) && text.includes(n)); if (k) return { name: k, from: '文字提到' };
  const d = text.match(DEPT); if (d) return { name: d[1] + (d[2] === '部门' ? '部' : d[2]), from: '文字提到' };
  return null;
}
