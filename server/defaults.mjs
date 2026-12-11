import fs from 'node:fs';
const SEED = new Map(), load = (f) => { if (!SEED.has(f)) SEED.set(f, fs.readFileSync(new URL('../seed/' + f, import.meta.url), 'utf8')); return JSON.parse(SEED.get(f)); };   // 种子文件只读一次磁盘
export const team = () => { try { return process.env.BF_TEAM_FILE ? JSON.parse(fs.readFileSync(process.env.BF_TEAM_FILE, 'utf8')) : load('team.json'); } catch { return null; } };   // BF_TEAM_FILE：测试或自定义部署时指定表格配置文件
// 部门专属内容都在 seed/ 里；换部门只换 seed，不改代码
export const dept = () => load('dept.json');
export const defaultRoutines = () => load('routines.json');
export const officialHolidays = () => load('holidays.json');
export const history = () => load('history.json');
export const EXEC_OPTS = { priority: '优先级', due: '交付日', startOn: '计划开始日', hours: '预估工时', type: '工作类型', title: '任务名称', collaborators: '协作人', requestedDue: '要求交付日', owner: '转给别人', cancel: '取消任务' };
export const EXEC_CFG = { types: '工作类型', items: '工作标准', routines: '日常任务' };
export const STATUSES = ['新提需', '待评估', '已排期', '进行中', '待验收', '已交付', '已归档', '已取消'];
export const OPEN = new Set(['新提需', '待评估', '已排期', '进行中']);
export const SCHEDULABLE = new Set(['已排期', '进行中']);

export function defaultConfig() {
  const { types, items } = load('standards.json'), D = dept(), pd = D.priorities || {};
  return {
    version: 1,
    types, items,
    priorities: [
      { id: 'P0', desc: pd.P0 || '管理层点名的当天急件、影响业务正常进行的异常', response: '2小时内开始处理，当天完成；可以打断手上的工作', canInterrupt: true },
      { id: 'P1', desc: pd.P1 || '有固定截止日期的', response: '按截止日往前倒排', canInterrupt: false },
      { id: 'P2', desc: pd.P2 || '常规事项，先来后到', response: '进周排期，先来后到', canInterrupt: false },
      { id: 'P3', desc: pd.P3 || '探索和沉淀，不挤占前三级', response: '每周固定半天，不挤占前三级', canInterrupt: false },
    ],
    rules: {
      dept: D.name, brief: D.brief || '',   // 部门名和一句话职责：给 AI 和界面用，换部门在设置里改
      work: { start: '10:00', end: '18:30', lunchStart: '12:00', lunchEnd: '13:30' },
      dataDays: 30, excludePeople: D.excludePeople || [], excludeProjects: D.excludeProjects || [],   // 只看近 N 天；离职人员和已砍项目不统计（表格不动）
      hoursPerDay: 6, p3Weekday: 5, p3Hours: 3,
      urgentWords: ['立即', '马上', '立刻', '紧急', '加急', '急件'],
      blockWords: ['等待', '卡住', '卡在', '暂缓', '搁置', '待确认', '延期'],
      excludeWords: D.excludeWords || [],
      stuckWorkdays: 2, warnBeforeDays: 1, autoAcceptHours: 48, remindMissingHours: 24,
      execEdit: ['priority', 'due', 'startOn', 'hours', 'type', 'title', 'collaborators'],   // 执行层对自己负责的任务还能改什么（管理层可调）
      execConfig: ['types', 'items', 'routines'],   // 执行层可维护的配置
      contentFirst: false,   // true=设计类没有定稿内容就不进排期；false=直接排，只标「缺定稿」
      autoStart: true, autoApprove: true,   // 新需求默认当天开始；插队默认批准
      autoPlan: true,   // 没负责人、没交付日、已过期的自动评级排期，不用人点确认
      hoursRef: true,   // 工时和日常时间只作参考：不推迟交付日、不顺延别的任务、不报排不下，以本人定的日期为准
      managerP0Direct: true,       // 管理层点名的急件直接算 P0
      autoShiftBumped: true, autoDue: true, notifyProgress: true, notifySchedule: true,       // 被插队挤掉的 P2/P3 自动顺延承诺日
    },
    calendar: { weekdays: [1, 2, 3, 4, 5], useOfficial: true, ranges: [] },
    routines: load('routines.json'),
    festivals: [
      { name: '大雪', date: '2026-12-07' }, { name: '冬至', date: '2026-12-22' }, { name: '平安夜', date: '2026-12-24' }, { name: '圣诞', date: '2026-12-25' }, { name: '元旦', date: '2027-01-01' },
      { name: '小寒', date: '2027-01-05' }, { name: '大寒', date: '2027-01-20' }, { name: '立春', date: '2027-02-04' }, { name: '除夕', date: '2027-02-05' }, { name: '春节', date: '2027-02-06' },
      { name: '情人节', date: '2027-02-14' }, { name: '雨水', date: '2027-02-19' }, { name: '元宵', date: '2027-02-20' }, { name: '妇女节', date: '2027-03-08' },
    ],
    claims: D.claims || [],
    bannedWords: [],
    automation: { mode: 'review', threshold: 0.85 },        // review=全部人工确认；auto=高置信自动入池
    // 用途 → 用哪个连接、哪个身份。连接本身（含密钥）存在 connections，不在这里
    feishu: {
      use: { messages: { conn: '', as: 'user' }, minutes: { conn: '', as: 'user' }, docs: { conn: '', as: 'user' }, base: { conn: '', as: 'user' }, send: { conn: '', as: 'bot' }, calendar: { conn: '', as: 'user' } },
      calendar: { enabled: false },
      collect: false,
      chats: [],                      // {id:'oc_', name, kind:'report'|'chat', enabled}
      docs: [],                       // {url, name, enabled}
      minutes: { enabled: false, days: 2 },
      base: { url: '', appToken: '', mode: 'off', pollSeconds: 60, memberTable: '', statusMap: null, statusBack: null, stuckValue: '', tables: { tasks: '', types: '', items: '', members: '', events: '', settings: '', releases: '', packages: '', daily: '' } },  // mode: off | read | write
      fieldMap: {},                   // 仅需求池：内部字段 → 表格列名（空=默认列名）
      notify: 'preview',              // off | preview | live
      quietStart: '21:00', quietEnd: '09:00',
    },
    ai: { enabled: false, redact: true },   // 供应商列表存 providers（含密钥）
    schedule: { daily: '20:00', morning: '09:00', pollMinutes: 30 },
    server: { host: '127.0.0.1', port: 18787, publicUrl: 'http://127.0.0.1:18787' },
  };
}
// 角色：manager 看全部；executor 只看自己负责/协作的；requester 只收通知，不登录
export const defaultMembers = () => structuredClone(dept().members || []);
