import './index.css';
import { AuthManager } from './modules/auth';
import { CalendarManager, canShowTimes, renderDateDetail } from './modules/calendar';
import { isApprovalList, renderDateApprovals, type DateApprovalState } from './modules/date-approvals';
import { WebViewManager } from './modules/webview';
import { CookieManager } from './modules/cookies';
import { CheckinManager } from './modules/checkin';
import { CheckinPanel } from './modules/checkin/ui';
import { SettingsManager } from './modules/settings';
import { initializeLoginPresetSettings } from './modules/login-preset-settings';
import { UIPreferencesManager, setupResizer, type Theme } from './modules/ui-preferences';
import { getAdjacentMonth, getCurrentYearmo } from './utils/date';
import type { AttendanceRecordSummary, IAttendanceRecordList } from './types';
const el = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const on = (id: string, action: () => void): void => el(id).addEventListener('click', action);
const auth = new AuthManager();
const settings = new SettingsManager();
const preferences = new UIPreferencesManager();
const calendar = new CalendarManager(el<HTMLDivElement>('calendar-container'));
const loginPreset = initializeLoginPresetSettings();
let activeData: IAttendanceRecordList | null = null;
let requestedMonth: string | undefined;
let monthRequest = 0;
let detailRequest = 0;
let verifying = false;
let verifyAgain = false;
let authenticated = false;
let loginVisible = false;
let selectedRecord: AttendanceRecordSummary | undefined;
let settingsTab = 'general';
let taskHeight = 240;
let lastRefresh: Date | null = null;
const monthCache = new Map<string, IAttendanceRecordList>();
function notice(title: string, message: string, type: 'info' | 'success' | 'warning' | 'error' = 'info'): void {
    el('app-notice').className = `notice ${type}`;
    el('app-notice-title').textContent = title;
    el('app-notice-message').textContent = message;
    if (el<HTMLDialogElement>('cookie-dialog').open)
        el('cookie-message').textContent = `${title}：${message}`;
    if (el<HTMLDialogElement>('preferences-dialog').open)
        el('preferences-message').textContent = `${title}：${message}`;
}
function openDialog(dialog: HTMLDialogElement, trigger?: HTMLElement): void {
    if (dialog.open)
        return;
    const previous = trigger || document.activeElement as HTMLElement;
    dialog.showModal();
    dialog.addEventListener('close', () => previous?.focus(), { once: true });
}
function confirmAction(title: string, message: string, confirmText = '确认'): Promise<boolean> {
    const dialog = el<HTMLDialogElement>('app-confirm-dialog');
    if (dialog.open)
        return Promise.resolve(false);
    el('app-confirm-title').textContent = title;
    el('app-confirm-message').textContent = message;
    el('app-confirm-ok-btn').textContent = confirmText;
    dialog.returnValue = 'cancel';
    openDialog(dialog);
    return new Promise(resolve => dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true }));
}
const cookies = new CookieManager(confirmAction, notice);
const webview = new WebViewManager(el<HTMLDivElement>('webview-container'), visible => {
    loginVisible = visible;
    el('login-workspace').classList.toggle('hidden', !visible);
    el('attendance-workspace').classList.toggle('hidden', visible);
    el('month-summary').classList.toggle('hidden', visible);
    el('login-back-btn').classList.toggle('hidden', !authenticated);
    syncControls();
}, message => notice('登录页面', message, 'warning'));
const panel = new CheckinPanel(() => { if (authenticated)
    void task.confirm();
else
    task.invalidateSession(); }, () => task.discard(), () => {
    const month = task.state.yearmo;
    task.discard();
    startTask(month);
}, (index, selected) => task.setSelected(index, selected), selected => task.selectAll(selected));
const task = new CheckinManager(state => {
    panel.render(state);
    syncControls();
}, async (yearmo) => {
    monthCache.delete(yearmo);
    if (requestedMonth === yearmo && authenticated)
        await loadMonth(yearmo);
    else if (authenticated) {
        const csrf = auth.getCsrf() || '';
        const result = await window.electronAPI.getAttendanceRecords(csrf, yearmo);
        if (auth.getCsrf() !== csrf)
            return;
        if (result.success && result.data && authenticated)
            monthCache.set(yearmo, result.data);
        else
            notice('刷新失败', '任务已结束，对应月份数据尚未更新，请稍后刷新。', 'warning');
    }
});
function syncControls(): void {
    for (const id of ['prev-month-btn', 'next-month-btn', 'today-btn', 'refresh-btn', 'detail-toggle'])
        el<HTMLButtonElement>(id).disabled = !authenticated || loginVisible;
    el<HTMLButtonElement>('analyze-btn').disabled = (!authenticated || loginVisible || !activeData || requestedMonth !== activeData.attendanceArchive.yearmo) && !task.hasTask();
    el<HTMLButtonElement>('analyze-btn').textContent = task.hasTask() ? '查看补签任务' : '分析补签';
    for (const id of ['clear-cookies-menu-item', 'account-login-btn', 'open-login-menu-item'])
        el<HTMLButtonElement>(id).disabled = task.isRunning() || verifying || loginPreset.isBusy();
}
function renderMonth(data: IAttendanceRecordList): void {
    ++detailRequest;
    activeData = data;
    auth.setYearmo(data.attendanceArchive.yearmo);
    const month = data.attendanceArchive.yearmo;
    el('month-title').textContent = `${month.slice(0, 4)}年${Number(month.slice(4))}月`;
    const summary = el('month-summary');
    summary.replaceChildren();
    const add = (text: string, className = ''): void => { const span = document.createElement('span'); span.textContent = text; span.className = className; summary.append(span); };
    add(`${data.attendanceArchive.begin} – ${data.attendanceArchive.end}`);
    add(`异常 ${data.records.filter(record => record.monthStatus === 0 && record.situation === -1).length} 天`, 'abnormal-count');
    const stats = data.attendanceStatistics;
    if (stats) {
        add(`迟到 ${stats.lateNum ?? 0}`);
        add(`早退 ${stats.leaveEarlyNum ?? 0}`);
        add(`缺勤 ${stats.absentNum ?? 0}`);
        add(`请假 / 外出 ${stats.leaveOrOut ?? 0}`);
    }
    selectedRecord = undefined;
    calendar.render(data, record => void selectDate(record));
    if (!selectedRecord)
        el('date-detail').innerHTML = '<div class="empty-state">本月暂无考勤记录</div>';
    syncControls();
}
function calendarMessage(message: string, retry = false): void {
    const box = el('calendar-message');
    box.classList.toggle('hidden', !message);
    box.replaceChildren(document.createTextNode(message));
    if (retry) {
        const button = document.createElement('button');
        button.textContent = '重试';
        button.addEventListener('click', () => void loadMonth(requestedMonth));
        box.append(button);
    }
}
async function loadMonth(yearmo = getCurrentYearmo()): Promise<void> {
    const csrf = auth.getCsrf();
    if (!authenticated || !csrf)
        return;
    const request = ++monthRequest;
    ++detailRequest;
    requestedMonth = yearmo;
    if (yearmo && monthCache.has(yearmo) && activeData?.attendanceArchive.yearmo !== yearmo)
        renderMonth(monthCache.get(yearmo) as IAttendanceRecordList);
    calendarMessage(activeData ? '正在更新考勤…' : '正在加载考勤…');
    el('load-status').textContent = '加载中';
    syncControls();
    try {
        const result = await window.electronAPI.getAttendanceRecords(csrf, yearmo);
        if (request !== monthRequest || !authenticated)
            return;
        if (!result.success || !result.data)
            throw new Error(result.error || '未能读取考勤数据');
        requestedMonth = result.data.attendanceArchive.yearmo;
        monthCache.set(requestedMonth, result.data);
        renderMonth(result.data);
        calendarMessage('');
        lastRefresh = new Date();
        el('refresh-status').textContent = `更新于 ${lastRefresh.toLocaleTimeString('zh-CN', { hour12: false })}`;
        el('load-status').textContent = '';
    }
    catch (error) {
        if (request !== monthRequest)
            return;
        const target = yearmo ? `${yearmo.slice(0, 4)}年${Number(yearmo.slice(4))}月` : '考勤';
        calendarMessage(`${target}加载失败${activeData ? '，仍显示上次数据' : ''}：${error instanceof Error ? error.message : '请重试'}`, true);
        el('load-status').textContent = '数据未更新';
        if (selectedRecord)
            void selectDate(selectedRecord);
    }
    syncControls();
}
async function selectDate(record: AttendanceRecordSummary): Promise<void> {
    selectedRecord = record;
    const request = ++detailRequest;
    const data = activeData;
    if (!data)
        return;
    const csrf = auth.getCsrf() || '';
    let approvals: DateApprovalState = { status: 'loading' };
    const monthShowsTimes = canShowTimes(data);
    let showTimes = monthShowsTimes;
    const isCurrent = (): boolean => request === detailRequest && authenticated;
    const displayApprovals = (): void => {
        const focused = document.activeElement?.id === 'approvals-retry';
        el('date-approvals').innerHTML = renderDateApprovals(approvals, showTimes);
        document.getElementById('approvals-retry')?.addEventListener('click', () => void loadApprovals());
        if (focused) document.getElementById('approvals-retry')?.focus();
    };
    const display = (signs = record.detailInfo?.signTimeList || []): void => {
        const focused = document.activeElement instanceof HTMLElement && el('date-detail').contains(document.activeElement) ? document.activeElement.id : '';
        el('date-detail').innerHTML = renderDateDetail(record, signs, showTimes, data.records.some(item => item.monthStatus === 0 && item.situation === -1));
        displayApprovals();
        on('prev-anomaly', () => calendar.selectAnomaly(-1));
        on('next-anomaly', () => calendar.selectAnomaly(1));
        if (focused)
            document.getElementById(focused)?.focus();
    };
    async function loadApprovals(): Promise<void> {
        if (!isCurrent()) return;
        approvals = { status: 'loading' };
        displayApprovals();
        try {
            const result = await window.electronAPI.getApproveBdkFlow(csrf, String(record.time));
            if (!isCurrent()) return;
            if (!result.success || !isApprovalList(result.data)) throw new Error('审批记录读取失败');
            approvals = { status: 'loaded', items: result.data };
        } catch {
            if (!isCurrent()) return;
            approvals = { status: 'error' };
        }
        displayApprovals();
    }
    async function loadDetails(): Promise<void> {
        el('detail-request-state').textContent = '正在更新详情…';
        try {
            const date = new Date(record.time * 1000);
            const key = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`;
            const result = await window.electronAPI.getAttendanceRecordByDate(csrf, key);
            if (!isCurrent()) return;
            if (!result.success || !result.data || !Array.isArray(result.data.signTimeList)) throw new Error('日期详情读取失败');
            showTimes = monthShowsTimes && Boolean(result.data.isShowClockTime);
            display(result.data.signTimeList);
        } catch {
            if (!isCurrent()) return;
            el('detail-request-state').textContent = '详情未更新，当前显示月度摘要。';
            const retry = document.createElement('button');
            retry.textContent = '重试';
            retry.addEventListener('click', () => void selectDate(record));
            el('detail-request-state').append(retry);
        }
    }
    display();
    await Promise.all([loadDetails(), loadApprovals()]);
}

function startTask(yearmo = activeData?.attendanceArchive.yearmo): void {
    if (task.hasTask()) {
        panel.show();
        return;
    }
    if (!authenticated || !yearmo || !auth.getCsrf())
        return;
    try {
        void task.start(auth.getCsrf() || '', yearmo, settings.loadCheckinTimeSettings());
        panel.show();
        resizeTask(taskHeight);
    }
    catch {
        notice('设置错误', '请检查补签时间设置。', 'error');
    }
}
function openLogin(): void {
    if (loginPreset.isBusy() || verifying)
        return;
    if (task.isRunning()) {
        notice('任务进行中', '请等待当前任务结束后再切换登录。', 'warning');
        return;
    }
    if (task.hasTask())
        task.discard();
    el<HTMLDialogElement>('preferences-dialog').close();
    el('user-popover').hidePopover();
    webview.destroy();
    webview.showLoginPage();
}
function resetSession(): void {
    authenticated = false;
    ++monthRequest;
    ++detailRequest;
    auth.clear();
    monthCache.clear();
    activeData = null;
    requestedMonth = undefined;
    calendar.clear();
    el('date-detail').innerHTML = '<div class="empty-state">登录后查看考勤</div>';
    el('refresh-status').textContent = '';
    el('load-status').textContent = '';
    task.invalidateSession();
}
async function verifySession(clearOnFailure = false): Promise<void> {
    if (verifying) {
        verifyAgain = true;
        return;
    }
    verifying = true;
    syncControls();
    el('session-status').textContent = '正在验证登录状态';
    try {
        const previousUser = auth.getUserInfo();
        const result = await auth.verifyCookies(clearOnFailure);
        if (result.success && result.data) {
            if (previousUser && (previousUser.employeeName !== result.data.employeeName || previousUser.companyName !== result.data.companyName)) {
                task.invalidateSession();
                monthCache.clear();
                activeData = null;
                calendar.clear();
            }
            authenticated = true;
            auth.updateTopBarDisplay(el('user-display-name'), 'loggedIn');
            auth.updateDropdownDisplay(el('dropdown-company'), el('dropdown-employee'), el('dropdown-csrf'));
            el('session-status').textContent = '已登录';
            el('app-notice').classList.add('hidden');
            webview.destroy();
            if (!task.isRunning())
                await loadMonth(requestedMonth);
        }
        else {
            resetSession();
            auth.updateTopBarDisplay(el('user-display-name'), 'loggedOut');
            el('session-status').textContent = '未登录';
            el('dropdown-company').textContent = '请先登录';
            el('dropdown-employee').textContent = '未登录';
            el('dropdown-csrf').textContent = '未登录';
            webview.showLoginPage();
            notice('请登录', '完成登录后将自动读取考勤记录。', 'warning');
        }
    }
    finally {
        verifying = false;
        syncControls();
        if (verifyAgain) {
            verifyAgain = false;
            void verifySession();
        }
    }
}
function populateTimes(): void {
    try {
        const value = settings.loadCheckinTimeSettings();
        el<HTMLInputElement>('checkin-start-time-input').value = value.startTime;
        el<HTMLInputElement>('checkin-end-time-input').value = value.endTime;
    }
    catch {
        el('checkin-settings-message').textContent = '补签设置无效，请恢复默认或重新保存。';
    }
}
function switchSettings(tab: string): void {
    if (loginPreset.isBusy())
        return;
    if (settingsTab === 'login')
        loginPreset.cleanup();
    settingsTab = tab;
    document.querySelectorAll<HTMLElement>('[data-settings-page]').forEach(page => { page.hidden = page.dataset.settingsPage !== tab; });
    document.querySelectorAll<HTMLElement>('[data-settings-tab]').forEach(button => { if (button.dataset.settingsTab === tab)
        button.setAttribute('aria-current', 'page');
    else
        button.removeAttribute('aria-current'); });
    if (tab === 'login')
        loginPreset.load();
}
const preferencesDialog = el<HTMLDialogElement>('preferences-dialog');
function closePreferences(): void {
    if (loginPreset.isBusy()) {
        el('preferences-message').textContent = '正在保存或读取登录设置，请稍候。';
        return;
    }
    preferencesDialog.close();
}
preferencesDialog.addEventListener('cancel', event => { if (loginPreset.isBusy())
    event.preventDefault(); });
preferencesDialog.addEventListener('close', () => { loginPreset.cleanup(); });
on('settings-menu-btn', () => {
    el('preferences-message').textContent = '';
    populateTimes();
    openDialog(preferencesDialog, el('settings-menu-btn'));
    if (settingsTab === 'login')
        loginPreset.load();
});
on('preferences-close', closePreferences);
document.querySelectorAll<HTMLElement>('[data-settings-tab]').forEach(button => button.addEventListener('click', () => switchSettings(button.dataset.settingsTab || 'general')));
el<HTMLSelectElement>('theme-select').value = preferences.value.theme;
el('theme-select').addEventListener('change', () => preferences.update({ theme: el<HTMLSelectElement>('theme-select').value as Theme }));
on('checkin-settings-save-btn', () => {
    const message = el('checkin-settings-message');
    try {
        const startTime = el<HTMLInputElement>('checkin-start-time-input').value;
        const endTime = el<HTMLInputElement>('checkin-end-time-input').value;
        if (!startTime || !endTime || startTime >= endTime)
            throw new Error('请填写有效时间，上班时间必须早于下班时间。');
        settings.saveCheckinTimeSettings({ startTime, endTime });
        message.className = 'settings-message success';
        message.textContent = '已保存，将用于下一次分析。';
    }
    catch (error) {
        message.className = 'settings-message error';
        message.textContent = error instanceof Error ? error.message : '保存失败';
    }
});
on('checkin-settings-reset-btn', () => {
    try {
        settings.resetCheckinTimeSettings();
        populateTimes();
        el('checkin-settings-message').textContent = '已恢复默认时间。';
    }
    catch {
        el('checkin-settings-message').textContent = '恢复失败，请重试。';
    }
});
on('view-cookies-menu-item', () => {
    const dialog = el<HTMLDialogElement>('cookie-dialog');
    el('cookie-message').textContent = '';
    el('cookie-dialog-display').textContent = '正在读取…';
    openDialog(dialog);
    void cookies.loadAll().then(value => cookies.renderCookieTree(value, el('cookie-dialog-display'))).catch(() => { el('cookie-dialog-display').textContent = 'Cookie 读取失败，请关闭后重试。'; });
});
on('close-dialog-btn', () => el<HTMLDialogElement>('cookie-dialog').close());
on('clear-cookies-menu-item', () => {
    void (async () => {
        if (task.isRunning() || verifying || loginPreset.isBusy() || !await confirmAction('清空 Cookie', '这会退出当前登录状态，并打开登录页。', '清空并退出'))
            return;
        try {
            const result = await cookies.clearAll();
            if (!result.success)
                throw new Error(result.error);
            resetSession();
            auth.updateTopBarDisplay(el('user-display-name'), 'loggedOut');
            el('session-status').textContent = '未登录';
            el('dropdown-csrf').textContent = '未登录';
            el('dropdown-employee').textContent = '未登录';
            el('dropdown-company').textContent = '请先登录';
            openLogin();
            notice('Cookie 已清空', '请重新登录。', 'success');
        }
        catch {
            notice('清空失败', '请稍后重试。', 'error');
        }
    })();
});
on('account-login-btn', openLogin);
on('open-login-menu-item', openLogin);
on('login-reload-btn', () => { webview.destroy(); webview.showLoginPage(); });
on('login-back-btn', () => { webview.destroy(); el('app-notice').classList.add('hidden'); });
on('app-notice-close-btn', () => el('app-notice').classList.add('hidden'));
function navigateMonth(offset: number): void {
    const month = requestedMonth || activeData?.attendanceArchive.yearmo;
    if (month)
        void loadMonth(getAdjacentMonth(month, offset));
}
on('prev-month-btn', () => navigateMonth(-1));
on('next-month-btn', () => navigateMonth(1));
on('today-btn', () => void loadMonth());
on('refresh-btn', () => void loadMonth(requestedMonth));
on('analyze-btn', () => startTask());
on('task-status', () => panel.show());
on('task-collapse', () => { panel.hide(); el('task-status').focus(); });
on('detail-toggle', () => preferences.update({ detailVisible: !preferences.value.detailVisible }));
setupResizer(el('detail-resizer'), 'x', () => el('date-detail').getBoundingClientRect().width, width => preferences.update({ detailWidth: Math.max(260, Math.min(380, window.innerWidth - 640, width)) }));
function resizeTask(height: number): void {
    const max = Math.max(180, Math.floor(el('workspace').clientHeight * .45));
    taskHeight = Math.max(180, Math.min(max, height));
    document.documentElement.style.setProperty('--task-height', `${taskHeight}px`);
    el('task-resizer').setAttribute('aria-valuenow', String(taskHeight));
    el('task-resizer').setAttribute('aria-valuemax', String(max));
}
setupResizer(el('task-resizer'), 'y', () => taskHeight, resizeTask);
window.addEventListener('resize', () => { preferences.apply(); resizeTask(taskHeight); });
syncControls();
void verifySession(true);
window.electronAPI.onCookiesUpdated(() => { void verifySession(); });
