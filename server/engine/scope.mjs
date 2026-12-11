// 统计范围：离职人员、已砍项目、超出时间范围的任务在应用里不统计、不排期、不提醒；表格数据不动
import { addDays, ymd } from './cal.mjs';
export function hiddenWhy(t, rules, today) {
  const P = rules.excludePeople || [], J = rules.excludeProjects || [], prj = String(t.extra?.所属项目 || '').split('、').filter(Boolean);
  const own = [t.owner, ...String(t.ownerRaw || '').split('、')].filter(Boolean); if (own.length && own.every(n => P.includes(n))) return '离职人员';
  if (prj.length && prj.every(n => J.includes(n))) return '项目已砍'; if (!rules.dataDays) return '';
  const cut = addDays(today, -rules.dataDays), day = (ms) => ms ? ymd(ms) : '', born = t.bornTs ? day(t.bornTs) : t.legacy ? '' : day(t.ts), act = t.legacy ? '' : day(t.progressTs), last = [born, act, t.due, t.requestedDue, t.deliveredOn, t.startedOn, t.extra?.开始时间, t.legacy ? '' : day(t.reviewTs)].filter(d => /^\d{4}-\d\d-\d\d$/.test(d || '')).sort().at(-1);
  return last && last < cut ? '超出时间范围' : '';
}
