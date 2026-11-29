import type { IApproveBdkFlow } from '../types';
import { escapeHtml } from '../utils/dom';
import { iconSvg } from '../utils/icons';

export type DateApprovalState =
  | { status: 'loading' }
  | { status: 'loaded'; items: IApproveBdkFlow[] }
  | { status: 'error' };

export function isApprovalList(value: unknown): value is IApproveBdkFlow[] {
  return Array.isArray(value) && value.every(item => item !== null && typeof item === 'object'
    && typeof item.flowSid === 'string' && typeof item.flowTypeName === 'string'
    && typeof item.startDate === 'number' && typeof item.isFinish === 'number');
}

/** startDate is the attendance time associated with the flow, not its submission time. */
function approvalTime(timestamp: number, showTimes: boolean): string {
  const date = new Date(timestamp * 1000);
  if (!Number.isFinite(timestamp) || timestamp <= 0 || Number.isNaN(date.getTime())) return '时间未知';
  const day = `${date.getMonth() + 1}月${date.getDate()}日`;
  return showTimes ? `${day} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}` : day;
}

export function renderDateApprovals(state: DateApprovalState, showTimes: boolean): string {
  const count = state.status === 'loaded' ? `<span class="approval-count">${state.items.length} 条</span>` : '';
  const heading = `<h3 id="date-approvals-title" class="detail-label">已提交审批${count}</h3>`;
  if (state.status === 'loading') return `${heading}<p class="muted" role="status">正在加载审批记录…</p>`;
  if (state.status === 'error') return `${heading}<div class="approval-error" role="status"><span>审批记录加载失败</span><button id="approvals-retry">重试</button></div>`;
  if (!state.items.length) return `${heading}<p class="muted">当天暂无已提交的审批</p>`;
  const rows = [...state.items].sort((a, b) => a.startDate - b.startDate).map(item => {
    // isFinish does not distinguish approved, rejected, or withdrawn outcomes.
    const status = item.isFinish === 1 ? '已结束' : item.isFinish === 0 ? '未结束' : '状态未知';
    return `<li class="approval-record"><span class="approval-icon">${iconSvg('clipboard-list')}</span><div class="approval-copy"><span class="approval-type">${escapeHtml(item.flowTypeName || '审批申请')}</span><span class="approval-time" title="审批对应的考勤时间">${approvalTime(item.startDate, showTimes)}</span></div><span class="approval-status">${status}</span></li>`;
  }).join('');
  return `${heading}<ul class="approval-list">${rows}</ul>`;
}
