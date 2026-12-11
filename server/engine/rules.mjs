// 分部门排期规则：rules.byDept[部门] 只存和全公司不同的项，取某人的规则时叠加在公司规则上
export const DEPT_KEYS = ['work', 'hoursPerDay', 'p3Weekday', 'p3Hours', 'stuckWorkdays', 'warnBeforeDays', 'autoAcceptHours', 'remindMissingHours', 'execEdit', 'contentFirst', 'hoursRef', 'autoPlan', 'autoStart', 'autoApprove', 'managerP0Direct', 'autoShiftBumped', 'notifyProgress', 'notifySchedule', 'priorities', 'rolePri'];
/** 提需人的角色：管理层 / 执行层 / 需求方（不在人员表里的也算需求方） */
export const ROLES = [['manager', '管理层'], ['executor', '执行层'], ['requester', '需求方']];
/** cfg.deptOf：姓名 → 部门（由服务层填）；没有部门或部门没单独设置时就是公司规则 */
/** 某人所在部门的优先级定义（P0-P3 什么情况算、响应要求、P0 能否插队）；没单独设置就用公司的 */
export const prioritiesOf = (cfg, name) => rulesOf(cfg, name).priorities || cfg.priorities;
export function rulesOf(cfg, name) { const R = cfg.rules, d = name && cfg.deptOf?.[name], o = d && R.byDept?.[d]; return o ? { ...R, ...o, work: { ...R.work, ...(o.work || {}) } } : R; }
