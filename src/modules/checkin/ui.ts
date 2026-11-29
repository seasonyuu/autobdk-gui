import type { CheckinTaskState } from '../../types';
import { escapeHtml } from '../../utils/dom';
import { iconSvg } from '../../utils/icons';
export function taskSummary(state: CheckinTaskState): string {
    const selected = state.items.filter(item => item.selected).length;
    const done = state.items.filter(item => item.status === 'success' || item.status === 'error').length;
    const failed = state.items.filter(item => item.status === 'error').length;
    if (state.phase === 'analyzing')
        return '正在分析考勤…';
    if (state.phase === 'preview')
        return state.items.length ? `已选 ${selected} / ${state.items.length} 条申请` : '未发现可生成的补签申请';
    if (state.phase === 'processing')
        return `正在补签 ${done}/${selected}`;
    if (state.phase === 'error')
        return '任务未完成，请核对错误';
    return `已完成 · 成功 ${done - failed} 条，失败 ${failed} 条${selected < state.items.length ? `，未选择 ${state.items.length - selected} 条` : ''}`;
}
export class CheckinPanel {
    private expanded = false;
    constructor(private confirm: () => void, private discard: () => void, private retry: () => void,
        private selectItem: (index: number, selected: boolean) => void, private selectAll: (selected: boolean) => void) { }
    show(): void { this.expanded = true; this.syncVisibility(); }
    hide(): void { this.expanded = false; this.syncVisibility(); }
    private syncVisibility(): void {
        document.getElementById('task-panel')?.classList.toggle('hidden', !this.expanded);
        document.getElementById('task-status')?.setAttribute('aria-expanded', String(this.expanded));
    }
    render(state: CheckinTaskState): void {
        const status = document.getElementById('task-status') as HTMLButtonElement;
        status.classList.toggle('hidden', state.phase === 'idle');
        if (state.phase === 'idle') {
            this.hide();
            return;
        }
        status.textContent = taskSummary(state);
        const title = document.getElementById('task-title') as HTMLElement;
        title.textContent = state.phase === 'processing' ? '正在补签' : state.phase === 'completed' ? '补签结果' : '补签任务';
        (document.getElementById('task-context') as HTMLElement).textContent = `${state.yearmo.slice(0, 4)}年${Number(state.yearmo.slice(4))}月 · 上班 ${state.settings.startTime} / 下班 ${state.settings.endTime}`;
        const content = document.getElementById('task-content') as HTMLElement;
        const oldScroll = content.querySelector('.task-table-scroll')?.scrollTop || 0;
        const active = document.activeElement instanceof HTMLElement && content.contains(document.activeElement) ? document.activeElement.id : '';
        const canSelect = state.phase === 'preview';
        const selected = state.items.filter(item => item.selected).length;
        const rows = state.items.map((item, index) => {
            const labels = { pending: !item.selected ? '未选择' : canSelect ? '待确认' : '未提交', processing: '提交中', success: '已提交', error: '失败' };
            const icons = { pending: 'clock', processing: 'clock', success: 'check-circle', error: 'x-circle' } as const;
            return `<tr>${canSelect ? `<td class="task-selection"><input type="checkbox" id="task-select-${index}" data-task-index="${index}" aria-label="选择 ${escapeHtml(item.date)} ${item.clockType === 1 ? '上班' : '下班'} ${escapeHtml(item.time)} 补签" ${item.selected ? 'checked' : ''}></td>` : ''}<td>${escapeHtml(item.date)}</td><td>${item.clockType === 1 ? '上班' : '下班'}</td><td>${escapeHtml(item.time)}</td><td><span class="task-state status-${item.status}">${iconSvg(icons[item.status])}${labels[item.status]}</span></td><td>${escapeHtml(item.error || '—')}</td></tr>`;
        }).join('');
        const warnings = state.warnings.map(warning => `${warning.date}：${warning.message}`).join('；');
        const done = state.items.filter(item => item.status === 'success' || item.status === 'error').length;
        content.innerHTML = `${state.phase === 'processing' ? `<progress class="task-progress" value="${done}" max="${selected}" aria-label="补签进度"></progress>` : ''}
      <div class="task-table-scroll">${state.error || warnings ? `<div class="task-error" role="alert">${escapeHtml(state.error || warnings)}</div>` : ''}
      ${state.items.length ? `<table><thead><tr>${canSelect ? '<th class="task-selection"><label><input type="checkbox" id="task-select-all">全选</label></th>' : ''}<th>日期</th><th>类型</th><th>拟补签时间</th><th>状态</th><th>错误原因</th></tr></thead><tbody>${rows}</tbody></table>` : `<div class="empty-state">${escapeHtml(taskSummary(state))}</div>`}</div>
      <div class="task-actions"><span class="task-summary" role="status">${escapeHtml(taskSummary(state))}${state.phase === 'processing' ? ' · 请保持应用开启' : ''}</span>
      ${canSelect && state.items.length ? `<button id="task-discard">放弃预览</button><button id="task-confirm" class="primary" ${selected ? '' : 'disabled'}>确认提交 ${selected} 条</button>` : ''}
      ${state.phase === 'error' || state.phase === 'completed' ? '<button id="task-retry">重新分析</button>' : ''}
      ${!['processing', 'analyzing'].includes(state.phase) && !(state.phase === 'preview' && state.items.length) ? '<button id="task-discard">结束任务</button>' : ''}</div>`;
        content.querySelector('.task-table-scroll')?.scrollTo(0, oldScroll);
        const selectAll = document.getElementById('task-select-all') as HTMLInputElement | null;
        if (selectAll) {
            selectAll.checked = selected === state.items.length;
            selectAll.indeterminate = selected > 0 && selected < state.items.length;
            selectAll.addEventListener('change', () => this.selectAll(selectAll.checked));
        }
        content.querySelectorAll<HTMLInputElement>('[data-task-index]').forEach(input => {
            input.addEventListener('change', () => this.selectItem(Number(input.dataset.taskIndex), input.checked));
        });
        document.getElementById('task-confirm')?.addEventListener('click', this.confirm);
        document.getElementById('task-discard')?.addEventListener('click', this.discard);
        document.getElementById('task-retry')?.addEventListener('click', this.retry);
        if (active)
            document.getElementById(active)?.focus();
    }
}
