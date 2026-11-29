// Offline-only bridge: this fixture never loads the application preload or real IPC handlers.
const { contextBridge } = require('electron');
const params = new URLSearchParams(window.location.search);
const fixtureDate = (params.get('fixtureDate') || '2026-08-12').split('-').map(Number);
const defaultMonth = params.get('defaultMonth') || '202608';
const attendancePeriod = params.get('attendancePeriod') === 'true';
// Freeze only the renderer's clock. Explicit timestamp construction still works normally.
contextBridge.executeInMainWorld({
  func: (parts) => {
    const RealDate = Date;
    const fixedTime = new RealDate(parts[0], parts[1] - 1, parts[2], 12).getTime();
    window.Date = class extends RealDate {
      constructor(...args) { super(...(args.length ? args : [fixedTime])); }
      static now() { return fixedTime; }
    };
  },
  args: [fixtureDate],
});
let cookieCallback = () => {};
let mode = 'normal';
let approvals = 0;
let monthCalls = 0;
let requestedMonths = [];
let failures = false;
let approvalMode = 'empty';
let detailCalls = 0;
const detailQueries = [];
const approvalQueries = [];
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
function signs(date) {
  const abnormal = mode === 'all-abnormal' || date === 7 || date === 12 || date === 25 || (attendancePeriod && date === 26);
  return [
    { clockAttribution: 1, clockTime: mode === 'all-abnormal' ? '10:48' : abnormal ? '' : '09:48', rangeId: 'start', rangeName: '上班', statusDesc: mode === 'all-abnormal' ? '迟到，需要核对上午打卡记录' : abnormal ? '缺卡' : '' },
    { clockAttribution: 2, clockTime: '19:06', rangeId: 'end', rangeName: '下班', statusDesc: '' },
  ];
}
function monthData(yearmo = defaultMonth) {
  const year = Number(yearmo.slice(0,4)), month = Number(yearmo.slice(4));
  const start = attendancePeriod ? new Date(year, month - 2, 26) : new Date(year, month - 1, 1);
  const finish = attendancePeriod ? new Date(year, month - 1, 25) : new Date(year, month, 0);
  const dates = [];
  for (const date = new Date(start); date <= finish; date.setDate(date.getDate() + 1)) dates.push(new Date(date));
  const format = date => `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
  return {
    attendanceArchive: { yearmo, begin: format(start), end: format(finish) },
    attendanceStatistics: { absentNum: 3, lateNum: 0, leaveEarlyNum: 0, leaveOrOut: 1, noWorkdayNum: 8 },
    isShowClockTime: mode !== 'private', showClockTime: mode !== 'private',
    records: dates.map(time => {
      const date = time.getDate(), entries = signs(date);
      return { date, time: time.getTime()/1000, monthStatus: 0, isToday: time.getFullYear() === fixtureDate[0] && time.getMonth() + 1 === fixtureDate[1] && date === fixtureDate[2] ? 1 : 0, isWorkday: time.getDay() % 6 ? 1 : 0, lunarShow: date === 7 ? '立秋' : '六月廿一', situation: entries[0].statusDesc ? -1 : 0, detailInfo: { signTimeList: entries }, containsData: 1 };
    }).sort((a, b) => a.date - b.date),
  };
}
contextBridge.exposeInMainWorld('fixture', {
  setMode: value => { mode = value; },
  setApprovalMode: value => { approvalMode = value; },
  counters: () => ({ approvals, monthCalls, requestedMonths, detailCalls, detailQueries, approvalQueries }),
  failMonths: value => { failures = value; },
  sessionChanged: () => cookieCallback(),
});
contextBridge.exposeInMainWorld('electronAPI', {
  verifyCookies: async () => ({ success: true, data: { csrf: 'offline-fixture', employeeName: '测试员工', companyName: '桌面界面测试 · 示例公司' } }),
  getAttendanceRecords: async (_csrf, month) => { monthCalls++; requestedMonths.push(month || null); if (mode === 'race') await delay(month === '202609' ? 250 : 30); return failures ? { success: false, error: '模拟网络错误' } : { success: true, data: monthData(month) }; },
  getAttendanceRecordByDate: async (_csrf, date) => { detailCalls++; detailQueries.push(date); await delay(mode === 'detail-race' && date.endsWith('07') ? 250 : 15); return mode === 'incomplete' && date.endsWith('07') ? { success: false, error: '模拟读取失败' } : { success: true, data: { signTimeList: signs(Number(date.slice(-2))), isShowClockTime: mode === 'private' ? 0 : 1 } }; },
  getApproveBdkFlow: async (_csrf, timestamp) => {
    approvalQueries.push(timestamp);
    const selectedMode = approvalMode;
    const day = new Date(Number(timestamp) * 1000).getDate();
    await delay(selectedMode === 'race' && day === 7 ? 250 : selectedMode === 'slow' ? 350 : 15);
    if (selectedMode === 'error') return { success: false, error: '模拟审批读取失败' };
    if (selectedMode === 'rejected') throw new Error('模拟连接失败');
    if (selectedMode === 'malformed') return { success: true, data: [null] };
    if (selectedMode === 'empty' || day === 12) return { success: true, data: [] };
    return { success: true, data: [
      { flowSid: `fixture-${day}-start`, flowTypeName: selectedMode === 'malicious' ? '<img src=x onerror=alert(1)>' : day === 8 ? '外出申请' : '补卡申请', startDate: Number(timestamp) + 10 * 3600, isFinish: 0 },
      { flowSid: `fixture-${day}-end`, flowTypeName: '补卡申请', startDate: Number(timestamp) + 19 * 3600, isFinish: 1 },
    ] };
  },
  newSignAgain: async () => ({ success: true, data: { departmentList: [{departmentId:'fixture'}], flowSettingId: 1, flow_type: 6 } }),
  startAttendanceApproval: async () => { approvals++; await delay(80); return { success: true }; },
  onCookiesUpdated: callback => { cookieCallback = callback; },
  getLoginPreset: async () => ({ success: true, data: { enabled: false, method: 'phone', account: '', hasPassword: false } }),
  saveLoginPreset: async request => ({ success: true, data: { ...request, hasPassword: request.password.action === 'replace' } }),
  clearLoginPreset: async () => ({ success: true, data: { enabled: false, method: 'phone', account: '', hasPassword: false } }),
  loadCookies: async () => [], clearCookiesFile: async () => ({success:true}),
});
