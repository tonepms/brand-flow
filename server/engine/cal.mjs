// 业务日历：一律按北京时间（UTC+8，无夏令时），与运行机器的时区无关
const OFF = 8 * 3600e3;
const p2 = (n) => String(n).padStart(2, '0');
export const cnParts = (ms = Date.now()) => { const d = new Date(ms + OFF);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), dow: d.getUTCDay() }; };
export const ymd = (ms = Date.now()) => { const p = cnParts(ms); return `${p.y}-${p2(p.m)}-${p2(p.d)}`; };
export const hm = (ms = Date.now()) => { const p = cnParts(ms); return `${p2(p.h)}:${p2(p.mi)}`; };
export const iso = (ms) => `${ymd(ms)}T${hm(ms)}:${p2(new Date(ms).getUTCSeconds())}+08:00`;
export const toMs = (d, t = '00:00') => Date.parse(`${d}T${t}:00+08:00`);
export const addDays = (d, n) => ymd(toMs(d, '12:00') + n * 86400e3);
export const diffDays = (a, b) => Math.round((toMs(b, '12:00') - toMs(a, '12:00')) / 86400e3);
export const dow = (d) => cnParts(toMs(d, '12:00')).dow;               // 0=周日
export const validYmd = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(toMs(s)) && ymd(toMs(s)) === s;
export function isWorkday(d, cal = {}) {
  if ((cal.makeup || []).includes(d)) return true;
  if ((cal.holidays || []).includes(d)) return false;
  const w = dow(d); return (cal.weekdays?.length ? cal.weekdays : [1, 2, 3, 4, 5]).includes(w);
}
/** 法定假日 + 自定义时间段 → 实际放假日 / 上班日。自定义优先于法定 */
export function expandCalendar(c = {}, official = {}) {
  const rest = new Set(), work = new Set(), each = (a, b, fn) => { for (let d = a, i = 0; d <= b && i < 400; d = addDays(d, 1), i++) fn(d); };
  if (c.useOfficial !== false) for (const y of Object.values(official)) for (const h of y.list) { each(h.start, h.end, d => rest.add(d)); for (const w of h.work) work.add(w); }
  for (const d of c.holidays || []) rest.add(d); for (const d of c.makeup || []) work.add(d);          // 旧版配置
  for (const r of c.ranges || []) each(r.start, r.end, d => { (r.kind === 'work' ? work : rest).add(d); (r.kind === 'work' ? rest : work).delete(d); });
  return { weekdays: c.weekdays?.length ? c.weekdays : [1, 2, 3, 4, 5], useOfficial: c.useOfficial !== false, ranges: c.ranges || [], holidays: [...rest].sort(), makeup: [...work].sort() };
}
export function nextWorkday(d, cal, includeSelf = true) { let x = includeSelf ? d : addDays(d, 1); for (let i = 0; i < 400 && !isWorkday(x, cal); i++) x = addDays(x, 1); return x; }
export function prevWorkday(d, cal, includeSelf = true) { let x = includeSelf ? d : addDays(d, -1); for (let i = 0; i < 400 && !isWorkday(x, cal); i++) x = addDays(x, -1); return x; }
export function addWorkdays(d, n, cal) { let x = d; for (let i = 0; i < n; i++) x = nextWorkday(x, cal, false); return x; }
export function workdaysBetween(a, b, cal) { let n = 0; for (let x = addDays(a, 1); x <= b; x = addDays(x, 1)) if (isWorkday(x, cal)) n++; return n; } // (a, b]

const CNN = { 一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 半: 0 };
const CN = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7 };
/** 从中文里解析日期，base 为消息当天 */
export function parseDate(text, base, cal) {
  const t = String(text || '');
  const pick = (y, m, d) => { const s = `${y}-${p2(m)}-${p2(d)}`; return validYmd(s) ? s : null; };
  let m;
  if ((m = t.match(/(20\d{2})[-/.年](\d{1,2})[-/.月](\d{1,2})/))) return pick(+m[1], +m[2], +m[3]);
  if ((m = t.match(/(?<!\d)(\d{1,2})月(\d{1,2})[日号]?/)) || (m = t.match(/(?<![\d.])(1[0-2]|0?[1-9])\/(3[01]|[12]\d|0?[1-9])(?![\d%/])/))) {
    let y = +base.slice(0, 4); let s = pick(y, +m[1], +m[2]); if (s && diffDays(s, base) > 120) s = pick(y + 1, +m[1], +m[2]); return s; }
  const ym = base.split('-').map(Number), mEnd = (k) => ymd(Date.UTC(ym[0], ym[1] + k, 0, 4));
  if ((m = t.match(/下个?月\s*(\d{1,2})[日号]/))) { const y = ym[1] === 12 ? ym[0] + 1 : ym[0]; return pick(y, ym[1] % 12 + 1, +m[1]); }
  if (/下个?月底/.test(t)) return mEnd(1); if (/下个?月初/.test(t)) { const y = ym[1] === 12 ? ym[0] + 1 : ym[0]; return nextWorkday(pick(y, ym[1] % 12 + 1, 1), cal); }
  if ((m = t.match(/(\d{1,2}|[一两二三四五六七八九十])\s*个?(工作日|天|周|星期)(?:之|以)?(?:后|内)/))) { const n = CNN[m[1]] || +m[1]; return /工作/.test(m[2]) ? addWorkdays(base, n, cal) : addDays(base, n * (/周|星期/.test(m[2]) ? 7 : 1)); }
  if (/大后天/.test(t)) return addDays(base, 3);
  if (/后天/.test(t)) return addDays(base, 2);
  if (/明[天日早晚]|明上午|明下午/.test(t)) return addDays(base, 1);
  if (/今[天日晚]|当天|立即|马上|立刻|下班前/.test(t)) return base;
  if ((m = t.match(/(下下|下|本|这|上上|上)?(?:个)?(?:周|星期|礼拜)([一二三四五六日天])(?!次)/))) {
    if (/上/.test(m[1] || '')) return null; const mon = addDays(base, -((dow(base) + 6) % 7)); let s = addDays(mon, CN[m[2]] - 1 + (m[1] === '下' ? 7 : m[1] === '下下' ? 14 : 0));
    if (!m[1] && s < base) s = addDays(s, 7); return s; }
  if (/(本|这)?周内|本周/.test(t)) { const mon = addDays(base, -((dow(base) + 6) % 7)); return prevWorkday(addDays(mon, 4), cal); }
  if (/下周/.test(t)) { const mon = addDays(base, -((dow(base) + 6) % 7)); return addDays(mon, 11); }
  if (/年底|年前|年内/.test(t)) return `${ym[0]}-12-31`;
  if (/月底|本月内|这个月内/.test(t)) { const [y, mo] = base.split('-').map(Number); return ymd(Date.UTC(y, mo, 0)); }
  if ((m = t.match(/(?<!\d)(\d{1,2})[号日](?!群|机|码)/))) { const [y, mo] = base.split('-').map(Number); let s = pick(y, mo, +m[1]); if (s && s < base) s = mo === 12 ? pick(y + 1, 1, +m[1]) : pick(y, mo + 1, +m[1]); return s; }
  return null;
}
