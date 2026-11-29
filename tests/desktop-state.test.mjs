import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { build } from 'esbuild';

async function load(entry, api = {}, globals = {}) {
  const { outputFiles } = await build({ entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs', write: false });
  const module = { exports: {} };
  vm.runInNewContext(outputFiles[0].text, { module, exports: module.exports, window: { electronAPI: api }, console: { warn() {}, log() {}, error() {} }, setTimeout: callback => callback(), ...globals });
  return module.exports;
}
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const settings = { startTime: '10:00', endTime: '19:00' };
const record = (date, extra = {}) => ({ date, monthStatus: 0, situation: -1, time: new Date(2026, 7, date).getTime()/1000, ...extra });
const signTimeList = [ { rangeName: '上班', clockAttribution: 1, clockTime: '', statusDesc: '缺卡', rangeId: 'start' }, { rangeName: '下班', clockAttribution: 2, clockTime: '19:00', statusDesc: '', rangeId: 'end' } ];
function bridge(records = [record(7)]) {
  let submitted = 0;
  return {
    getAttendanceRecords: async () => ({ success: true, data: { records } }),
    getAttendanceRecordByDate: async () => ({ success: true, data: { signTimeList } }),
    getApproveBdkFlow: async () => ({ success: true, data: [] }),
    newSignAgain: async () => ({ success: true, data: { departmentList: [{ departmentId: 'fixture' }], flow_type: 6, flowSettingId: 1 } }),
    startAttendanceApproval: async () => { submitted++; return { success: true }; },
    submitted: () => submitted,
  };
}

test('date selection keeps a valid selection, then prefers today, anomaly, first period date', async () => {
  const { chooseDate } = await load('src/modules/calendar.ts');
  const days = [record(1,{ situation:0 }), record(2), record(3,{ isToday:1 }), record(31,{ monthStatus:1 })];
  assert.equal(chooseDate(days,days[0].time),days[0].time); assert.equal(chooseDate(days,days[3].time),days[2].time);
  assert.equal(chooseDate(days.slice(0,2)),days[1].time); assert.equal(chooseDate(days.slice(0,1)),days[0].time); assert.equal(chooseDate([]),undefined);
});
test('attendance calendar orders previous-month dates first and preserves missing dates and weekday alignment', async () => {
  const { getCalendarDays, chooseDate } = await load('src/modules/calendar.ts');
  const previous = record(26, { time: new Date(2026, 6, 26).getTime()/1000 });
  const current = record(1);
  const data = { attendanceArchive: { yearmo: '202608', begin: '2026-7-26', end: '2026-8-25' }, records: [current, record(26), previous] };
  const days = getCalendarDays(data);
  assert.equal(days.length, 31);
  assert.deepEqual(Array.from(days.slice(0, 8), day => day.date.getDate()), [26,27,28,29,30,31,1,2]);
  assert.equal(days[0].date.getDay(), 0);
  assert.equal(days[0].record, previous); assert.equal(days[6].record, current);
  assert.equal(days[1].record, undefined);
  assert.equal(days.at(-1).date.getDate(), 25);
  assert.equal(chooseDate([current, previous]), previous.time);
  assert.equal(chooseDate([current, previous], current.time), current.time);
});
test('attendance periods handle year boundaries, leap February and the default 26–25 period', async () => {
  const { getCalendarDays } = await load('src/modules/calendar.ts');
  for (const [yearmo, begin, end, length] of [
    ['202601', '2025-12-26', '2026-01-25', 31],
    ['202403', '2024-02-26', '2024-03-25', 29],
    ['202603', '2026-02-26', '2026-03-25', 28],
    ['202611', '', '', 31],
  ]) {
    const days = getCalendarDays({ attendanceArchive: { yearmo, begin, end }, records: [] });
    assert.equal(days.length, length);
    assert.equal(days[0].date.getDate(), 26); assert.equal(days.at(-1).date.getDate(), 25);
    assert.equal(days.at(-1).date.getMonth() + 1, Number(yearmo.slice(4)));
    if (yearmo === '202601') assert.equal(days[0].date.getFullYear(), 2025);
    if (yearmo === '202403') assert.equal(days[3].date.getDate(), 29);
  }
});
test('time visibility requires both monthly display flags', async () => {
  const { canShowTimes } = await load('src/modules/calendar.ts');
  assert.equal(canShowTimes({ isShowClockTime:true, showClockTime:true }),true);
  assert.equal(canShowTimes({ isShowClockTime:false, showClockTime:true }),false);
  assert.equal(canShowTimes({ isShowClockTime:true, showClockTime:false }),false);
});
test('analysis excludes adjacent months and reports partial detail failures', async () => {
  const api = bridge([record(7),record(8),record(31,{monthStatus:1})]);
  let calls = 0;
  api.getAttendanceRecordByDate = async (_csrf, date) => { calls++; return date.endsWith('07') ? { success:false } : { success:true, data:{signTimeList} }; };
  const { AttendanceAnalyzer } = await load('src/modules/checkin/analyzer.ts',api);
  const result = await new AttendanceAnalyzer('fixture','202608',settings).analyze();
  assert.equal(result.items.length,1); assert.equal(result.warnings.length,1); assert.equal(result.warnings[0].date,'08-07'); assert.equal(calls,2);
});
test('failure to inspect existing approvals blocks analysis instead of generating duplicates', async () => {
  const api=bridge(); api.getApproveBdkFlow=async () => ({success:false});
  const { AttendanceAnalyzer }=await load('src/modules/checkin/analyzer.ts',api);
  const result=await new AttendanceAnalyzer('fixture','202608',settings).analyze();
  assert.equal(result.items.length,0); assert.equal(result.warnings.length,1);
});
test('one task owns analysis and freezes its month and settings until explicitly discarded', async () => {
  const pending=deferred(), api=bridge(); let calls=0;
  api.getAttendanceRecords=async () => { calls++; return pending.promise; };
  const { CheckinManager }=await load('src/modules/checkin/index.ts',api);
  const manager=new CheckinManager(() => {},async () => {});
  const input={...settings}; const start=manager.start('fixture','202608',input); input.startTime='11:00';
  await manager.start('other','202609',settings); manager.discard();
  assert.equal(manager.state.phase,'analyzing'); assert.equal(calls,1); assert.equal(manager.state.yearmo,'202608'); assert.equal(manager.state.settings.startTime,'10:00');
  pending.resolve({success:true,data:{records:[record(7)]}}); await start;
  assert.equal(manager.state.phase,'preview'); assert.equal(api.submitted(),0);
  await manager.start('other','202609',settings); assert.equal(calls,1);
  manager.discard(); assert.equal(manager.state.phase,'idle');
});
test('only confirmation executes; repeated confirmation cannot duplicate submission; refresh targets original month', async () => {
  const api=bridge(), pending=deferred(); let calls=0, refreshed='';
  api.startAttendanceApproval=async () => { calls++; return pending.promise; };
  const { CheckinManager }=await load('src/modules/checkin/index.ts',api);
  const manager=new CheckinManager(() => {},async month => { refreshed=month; });
  await manager.start('fixture','202608',settings); assert.equal(calls,0);
  const execution=manager.confirm(); await manager.confirm(); manager.discard();
  await Promise.resolve(); assert.equal(calls,1); assert.equal(manager.state.phase,'processing');
  pending.resolve({success:true}); await execution;
  assert.equal(manager.state.phase,'completed'); assert.equal(refreshed,'202608'); assert.equal(manager.state.items[0].status,'success');
});
test('incomplete analysis and zero-item previews cannot submit', async () => {
  for (const incomplete of [true,false]) {
    const api=bridge(incomplete ? [record(7)] : []);
    if (incomplete) api.getAttendanceRecordByDate=async () => ({success:false});
    const { CheckinManager }=await load('src/modules/checkin/index.ts',api);
    const manager=new CheckinManager(() => {},async () => {});
    await manager.start('fixture','202608',settings); await manager.confirm();
    assert.equal(api.submitted(),0); assert.equal(manager.state.phase,incomplete ? 'error' : 'preview');
  }
});
test('preview defaults to all selected and submits only selected shifts, with matching progress', async () => {
  const api = bridge(), submitted = [], pending = deferred(), started = deferred();
  api.getAttendanceRecordByDate = async () => ({ success: true, data: { signTimeList: signTimeList.map(item => ({ ...item, clockTime: '', statusDesc: '缺卡' })) } });
  api.startAttendanceApproval = async (_csrf, approval) => { submitted.push(approval); started.resolve(); return pending.promise; };
  const { CheckinManager } = await load('src/modules/checkin/index.ts', api);
  const { taskSummary } = await load('src/modules/checkin/ui.ts');
  const manager = new CheckinManager(() => {}, async () => {});
  await manager.start('fixture', '202608', settings);
  assert.deepEqual(Array.from(manager.state.items, item => item.selected), [true, true]);
  manager.setSelected(0, false);
  assert.equal(taskSummary(manager.state), '已选 1 / 2 条申请');
  await manager.start('fixture', '202608', settings);
  assert.equal(manager.state.items[0].selected, false);
  const execution = manager.confirm();
  await started.promise;
  assert.equal(taskSummary(manager.state), '正在补签 0/1');
  manager.selectAll(true); manager.setSelected(1, false);
  assert.deepEqual(Array.from(manager.state.items, item => item.selected), [false, true]);
  pending.resolve({ success: true }); await execution;
  assert.equal(submitted.length, 1); assert.equal(submitted[0].clockType, 2); assert.equal(submitted[0].timeRangeId, 'end');
  assert.deepEqual(Array.from(manager.state.items, item => item.status), ['pending', 'success']);
  assert.equal(taskSummary(manager.state), '已完成 · 成功 1 条，失败 0 条，未选择 1 条');
  manager.discard(); await manager.start('fixture', '202608', settings);
  assert.ok(manager.state.items.every(item => item.selected));
});
test('clearing selection prevents configuration and submission requests until items are selected again', async () => {
  const api = bridge([record(7), record(8)]); let configs = 0, refreshed = 0;
  const getConfig = api.newSignAgain;
  api.newSignAgain = async () => { configs++; return getConfig(); };
  const { CheckinManager } = await load('src/modules/checkin/index.ts', api);
  const manager = new CheckinManager(() => {}, async () => { refreshed++; });
  await manager.start('fixture', '202608', settings);
  manager.selectAll(false); await manager.confirm();
  assert.equal(manager.state.phase, 'preview'); assert.equal(configs, 0); assert.equal(api.submitted(), 0); assert.equal(refreshed, 0);
  manager.selectAll(true); await manager.confirm();
  assert.equal(api.submitted(), 2); assert.equal(refreshed, 1);
});
test('partial submission failure preserves each item result', async () => {
  const api=bridge([record(7),record(8)]); let calls=0;
  api.startAttendanceApproval=async () => ++calls === 1 ? {success:true} : {success:false,error:'模拟失败'};
  const { CheckinManager }=await load('src/modules/checkin/index.ts',api);
  const manager=new CheckinManager(() => {},async () => {});
  await manager.start('fixture','202608',settings); await manager.confirm();
  assert.equal(manager.state.phase,'completed'); assert.deepEqual(Array.from(manager.state.items,item => item.status),['success','error']); assert.equal(manager.state.items[1].error,'模拟失败');
});
test('transport failure leaves an explicit unconfirmed result and does not submit remaining items', async () => {
  const api=bridge([record(7),record(8)]); let calls=0;
  api.startAttendanceApproval=async () => { calls++; throw new Error('模拟网络错误'); };
  const { CheckinManager }=await load('src/modules/checkin/index.ts',api);
  const manager=new CheckinManager(() => {},async () => {});
  await manager.start('fixture','202608',settings); await manager.confirm();
  assert.equal(manager.state.phase,'error'); assert.equal(calls,1); assert.equal(manager.state.items[0].status,'error'); assert.equal(manager.state.items[1].status,'pending');
});
test('session invalidation prevents stale analysis from enabling confirmation', async () => {
  const api=bridge(), pending=deferred(); api.getAttendanceRecords=async () => pending.promise;
  const { CheckinManager }=await load('src/modules/checkin/index.ts',api);
  const manager=new CheckinManager(() => {},async () => {});
  const start=manager.start('fixture','202608',settings); manager.invalidateSession();
  pending.resolve({success:true,data:{records:[record(7)]}}); await start; await manager.confirm();
  assert.equal(manager.state.phase,'error'); assert.equal(api.submitted(),0);
});
test('session invalidation during execution stops remaining submissions after the in-flight request', async () => {
  const api=bridge([record(7),record(8)]), pending=deferred(), started=deferred(); let calls=0;
  api.startAttendanceApproval=async () => { calls++; started.resolve(); return pending.promise; };
  const { CheckinManager }=await load('src/modules/checkin/index.ts',api);
  const manager=new CheckinManager(() => {},async () => {});
  await manager.start('fixture','202608',settings); const execute=manager.confirm();
  await started.promise; manager.invalidateSession(); pending.resolve({success:true}); await execute;
  assert.equal(calls,1); assert.equal(manager.state.phase,'error'); assert.equal(manager.state.items[0].status,'success'); assert.equal(manager.state.items[1].status,'pending');
});

test('current month uses the local calendar date, including year boundaries', async () => {
  const { getCurrentYearmo } = await load('src/utils/date.ts');
  assert.equal(getCurrentYearmo(new Date(2026, 10, 29, 12)), '202611');
  assert.equal(getCurrentYearmo(new Date(2026, 11, 31, 23, 59)), '202612');
  assert.equal(getCurrentYearmo(new Date(2027, 0, 1, 0, 1)), '202701');
});

test('date approvals render loading, empty and recoverable failure as distinct states', async () => {
  const { renderDateApprovals } = await load('src/modules/date-approvals.ts');
  assert.match(renderDateApprovals({status:'loading'},true), /正在加载审批记录/);
  assert.match(renderDateApprovals({status:'loaded',items:[]},true), /当天暂无已提交的审批/);
  const error = renderDateApprovals({status:'error'},true);
  assert.match(error, /approvals-retry/); assert.doesNotMatch(error, /当天暂无/);
});
test('date approval rows escape names, order by attendance time, and never infer approval outcome', async () => {
  const document = { createElement: () => ({ textContent: '', get innerHTML() { return this.textContent.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;'); } }) };
  const { renderDateApprovals } = await load('src/modules/date-approvals.ts', {}, { document });
  const start = new Date(2026,7,7,10).getTime()/1000;
  const items = [
    {flowSid:'end',flowTypeName:'补卡申请',isFinish:1,startDate:start+9*3600},
    {flowSid:'start',flowTypeName:'<img src=x onerror=alert(1)>',isFinish:0,startDate:start},
    {flowSid:'unknown',flowTypeName:'其他申请',isFinish:99,startDate:start+10*3600},
  ];
  const html = renderDateApprovals({status:'loaded',items},true);
  assert.match(html,/&lt;img/); assert.doesNotMatch(html,/<img/);
  assert.ok(html.indexOf('10:00') < html.indexOf('19:00'));
  assert.match(html,/未结束/); assert.match(html,/已结束/); assert.match(html,/状态未知/);
  assert.doesNotMatch(html,/审批通过|已批准|提交时间/);
  const hidden = renderDateApprovals({status:'loaded',items},false);
  assert.match(hidden,/8月7日/); assert.doesNotMatch(hidden,/10:00|19:00/);
});
test('malformed approval responses cannot masquerade as an empty list', async () => {
  const { isApprovalList } = await load('src/modules/date-approvals.ts');
  assert.equal(isApprovalList([]),true);
  assert.equal(isApprovalList([{flowSid:'fixture',flowTypeName:'补卡',isFinish:0,startDate:123}]),true);
  for (const value of [null,{},[null],[{}]]) assert.equal(isApprovalList(value),false);
});
