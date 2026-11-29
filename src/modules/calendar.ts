import { AttendanceClockType, type AttendanceRecordSummary, type IAttendanceRecordList, type AttendanceSignTime } from '../types';
import { escapeHtml } from '../utils/dom';
import { iconSvg } from '../utils/icons';
export function chooseDate(records: AttendanceRecordSummary[], previous?: number): number | undefined {
    const days = records.filter(record => record.monthStatus === 0).sort((a, b) => a.time - b.time);
    return days.find(record => record.time === previous)?.time
        ?? days.find(record => record.isToday === 1)?.time
        ?? days.find(record => record.situation === -1)?.time
        ?? days[0]?.time;
}
function localDay(time: number): number {
    const date = new Date(time * 1000);
    return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}
function parseArchiveDate(value: string): Date | undefined {
    const parts = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(value);
    if (!parts)
        return undefined;
    const [, year, month, day] = parts.map(Number);
    const date = new Date(year, month - 1, day);
    return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : undefined;
}
/** Build the attendance period in local date order, including days without records. */
export function getCalendarDays(data: IAttendanceRecordList): { date: Date; record?: AttendanceRecordSummary }[] {
    const { yearmo, begin, end } = data.attendanceArchive;
    const year = Number(yearmo.slice(0, 4)), month = Number(yearmo.slice(4, 6));
    let start = parseArchiveDate(begin), finish = parseArchiveDate(end);
    if (!start || !finish || finish < start) {
        start = new Date(year, month - 2, 26);
        finish = new Date(year, month - 1, 25);
    }
    const records = new Map(data.records.filter(record => record.monthStatus === 0).map(record => [localDay(record.time), record]));
    const days: { date: Date; record?: AttendanceRecordSummary }[] = [];
    for (const date = new Date(start); date <= finish; date.setDate(date.getDate() + 1))
        days.push({ date: new Date(date), record: records.get(date.getTime()) });
    return days;
}
export function canShowTimes(data: IAttendanceRecordList): boolean {
    return Boolean(data.isShowClockTime && data.showClockTime);
}
export class CalendarManager {
    private data: IAttendanceRecordList | null = null;
    private days: ReturnType<typeof getCalendarDays> = [];
    private selected?: number;
    private onSelectDate: (record: AttendanceRecordSummary) => void = () => undefined;
    constructor(private container: HTMLDivElement) { }
    render(data: IAttendanceRecordList, onSelectDate: (record: AttendanceRecordSummary) => void): void {
        const restoreFocus = this.container.contains(document.activeElement);
        const previous = this.data?.attendanceArchive.yearmo === data.attendanceArchive.yearmo ? this.selected : undefined;
        this.data = data;
        this.onSelectDate = onSelectDate;
        this.days = getCalendarDays(data);
        this.selected = chooseDate(this.days.flatMap(day => day.record ? [day.record] : []), previous);
        const offset = this.days[0].date.getDay();
        const weeks = Math.ceil((offset + this.days.length) / 7);
        const cells: string[] = [];
        for (let slot = 0; slot < weeks * 7; slot++) {
            const day = this.days[slot - offset];
            if (!day) {
                cells.push('<div class="calendar-day empty" aria-hidden="true"></div>');
                continue;
            }
            const { record } = day;
            const date = day.date.getDate(), month = day.date.getMonth() + 1;
            const selected = !!record && record.time === this.selected;
            const classes = ['calendar-day', record?.isToday === 1 ? 'today' : '', record?.isWorkday === 0 ? 'weekend' : '', record?.situation === -1 ? 'abnormal' : '', selected ? 'selected' : ''].join(' ');
            const signs = record?.detailInfo?.signTimeList || [];
            const message = signs.map(sign => sign.statusDesc).filter(Boolean).join('、') || (record?.situation === -1 ? '考勤异常' : '');
            const times = canShowTimes(data) ? `<div class="day-times"><span>上 ${escapeHtml(signs.find(sign => sign.clockAttribution === 1)?.clockTime || '—')}</span><span>下 ${escapeHtml(signs.find(sign => sign.clockAttribution === 2)?.clockTime || '—')}</span></div>` : '';
            const monthLabel = slot === offset || date === 1 ? `<span class="day-month">${month}月</span>` : '';
            cells.push(`<button class="${classes}" data-date="${date}" data-time="${record?.time ?? day.date.getTime() / 1000}" ${record ? '' : 'disabled'} tabindex="${selected ? 0 : -1}" aria-pressed="${selected}" aria-label="${day.date.getFullYear()}年${month}月${date}日${message ? `，${escapeHtml(message)}` : ''}"><span class="day-heading"><span class="day-lunar">${monthLabel}${escapeHtml(record?.lunarShow || '')}</span><span class="day-number">${date}</span></span>${times}${message ? `<span class="day-status" title="${escapeHtml(message)}">${iconSvg('alert-circle')}<span>${escapeHtml(message)}</span></span>` : ''}</button>`);
        }
        this.container.innerHTML = `<div class="calendar-weekdays">${['日', '一', '二', '三', '四', '五', '六'].map(day => `<span class="weekday">${day}</span>`).join('')}</div><div class="calendar-days" style="--weeks:${weeks}">${cells.join('')}</div>`;
        this.container.querySelectorAll<HTMLButtonElement>('button[data-date]').forEach(button => {
            button.addEventListener('click', () => this.select(Number(button.dataset.time)));
            button.addEventListener('keydown', event => {
                const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
                if (step === undefined)
                    return;
                event.preventDefault();
                const index = this.days.findIndex(day => day.date.getTime() === localDay(Number(button.dataset.time)));
                const target = this.days[index + step]?.record;
                if (target)
                    this.select(target.time, true);
            });
        });
        if (this.selected !== undefined)
            this.select(this.selected, restoreFocus);
    }
    select(time: number, focus = false): void {
        const record = this.days.find(day => day.record?.time === time)?.record;
        if (!record)
            return;
        this.selected = time;
        this.container.querySelectorAll<HTMLButtonElement>('button[data-date]').forEach(button => {
            const selected = Number(button.dataset.time) === time;
            button.classList.toggle('selected', selected);
            button.setAttribute('aria-pressed', String(selected));
            button.tabIndex = selected ? 0 : -1;
            if (selected && focus)
                button.focus();
        });
        this.onSelectDate(record);
    }
    selectAnomaly(direction: number): void {
        const days = this.days.flatMap(day => day.record?.situation === -1 ? [day.record.time] : []);
        const date = direction > 0 ? days.find(day => day > (this.selected || 0)) ?? days[0] : [...days].reverse().find(day => day < (this.selected || 0)) ?? days[days.length - 1];
        if (date !== undefined)
            this.select(date);
    }
    clear(): void { this.data = null; this.days = []; this.selected = undefined; this.container.innerHTML = ''; }
}
export function renderDateDetail(record: AttendanceRecordSummary, signs: AttendanceSignTime[], showTimes: boolean, hasAnomalies: boolean): string {
    const date = new Date(record.time * 1000);
    const messages = signs.map(sign => sign.statusDesc).filter(Boolean);
    return `<div class="detail-heading"><h2>${date.getMonth() + 1}月${date.getDate()}日</h2><span class="muted">星期${'日一二三四五六'[date.getDay()]}</span></div>
    <div class="detail-meta"><span>${record.isWorkday === 1 ? '工作日' : '休息日'}</span><span>${escapeHtml(record.lunarShow || '')}</span>${record.isToday ? '<span>今天</span>' : ''}</div>
    ${record.situation === -1 ? `<div class="detail-alert">${escapeHtml(messages.join('、') || '考勤异常，请核对打卡记录')}</div>` : `<div class="detail-normal">${iconSvg('check-circle')}<span>${signs.length ? '无异常标记' : '暂无异常标记'}</span></div>`}
    <div class="detail-label">打卡记录</div>
    ${signs.length ? signs.map(sign => `<div class="detail-record"><span>${escapeHtml(sign.rangeName || AttendanceClockType[sign.clockAttribution] || '打卡')}</span><time>${showTimes ? escapeHtml(sign.clockTime || '—') : '—'}</time><span class="record-status ${sign.statusDesc ? 'warning' : ''}">${escapeHtml(sign.statusDesc || (sign.clockTime ? '正常' : '暂无打卡时间'))}</span></div>`).join('') : '<p class="muted">暂无打卡明细</p>'}
    ${!showTimes ? '<p class="muted">当前考勤设置不展示打卡时间。</p>' : ''}
    <div id="detail-request-state" class="muted" role="status"></div>
    <section id="date-approvals" class="date-approvals" aria-labelledby="date-approvals-title"></section>
    <div class="detail-navigation"><button id="prev-anomaly" ${hasAnomalies ? '' : 'disabled'}>上一异常日</button><button id="next-anomaly" ${hasAnomalies ? '' : 'disabled'}>下一异常日</button></div>`;
}
