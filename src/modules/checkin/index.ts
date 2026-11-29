import type { CheckinTaskState, CheckinTimeSettings } from '../../types';
import { AttendanceAnalyzer } from './analyzer';
import { CheckinExecutor } from './executor';
/** A single task outlives its presentation. Hiding the panel never starts or stops work. */
export class CheckinManager {
    private csrf = '';
    private generation = 0;
    private sessionValid = true;
    readonly state: CheckinTaskState = { phase: 'idle', yearmo: '', settings: { startTime: '', endTime: '' }, items: [], warnings: [] };
    constructor(private onChange: (state: CheckinTaskState) => void, private onRefresh: (yearmo: string) => Promise<void>) { }
    isRunning(): boolean { return this.state.phase === 'processing' || this.state.phase === 'analyzing'; }
    hasTask(): boolean { return this.state.phase !== 'idle'; }
    async start(csrf: string, yearmo: string, settings: CheckinTimeSettings): Promise<void> {
        if (this.hasTask()) {
            this.onChange(this.state);
            return;
        }
        this.csrf = csrf;
        this.sessionValid = true;
        const generation = ++this.generation;
        Object.assign(this.state, { phase: 'analyzing', yearmo, settings: { ...settings }, items: [], warnings: [], error: undefined });
        this.onChange(this.state);
        try {
            const result = await new AttendanceAnalyzer(csrf, yearmo, { ...settings }).analyze();
            if (generation !== this.generation)
                return;
            Object.assign(this.state, result, {
                items: result.items.map(item => ({ ...item, selected: true })),
                phase: result.warnings.length ? 'error' : 'preview',
            });
        }
        catch (error) {
            if (generation !== this.generation)
                return;
            this.state.phase = 'error';
            this.state.error = error instanceof Error ? error.message : '分析失败，请重试';
        }
        this.onChange(this.state);
    }
    setSelected(index: number, selected: boolean): void {
        if (this.state.phase !== 'preview' || !this.state.items[index])
            return;
        this.state.items[index].selected = selected;
        this.onChange(this.state);
    }
    selectAll(selected: boolean): void {
        if (this.state.phase !== 'preview')
            return;
        this.state.items.forEach(item => { item.selected = selected; });
        this.onChange(this.state);
    }
    async confirm(): Promise<void> {
        if (this.state.phase !== 'preview' || this.state.warnings.length)
            return;
        const selectedItems = this.state.items.filter(item => item.selected);
        if (!selectedItems.length)
            return;
        this.state.phase = 'processing';
        this.onChange(this.state);
        try {
            await new CheckinExecutor(this.csrf, () => this.sessionValid).execute(selectedItems, () => this.onChange(this.state));
            this.state.phase = 'completed';
        }
        catch (error) {
            this.state.phase = 'error';
            this.state.error = error instanceof Error ? error.message : '补签过程出错';
            this.state.items.forEach(item => {
                if (item.status === 'processing') {
                    item.status = 'error';
                    item.error = '提交结果未确认，请重新分析后核对';
                }
            });
        }
        this.onChange(this.state);
        try {
            await this.onRefresh(this.state.yearmo);
        }
        catch { /* Refresh errors are displayed by the workspace. */ }
    }
    invalidateSession(): void {
        if (!this.hasTask())
            return;
        this.sessionValid = false;
        this.state.error = '登录状态已变化，请重新登录后重新分析。';
        if (this.state.phase !== 'processing') {
            ++this.generation;
            this.state.phase = 'error';
        }
        this.onChange(this.state);
    }
    discard(): void {
        if (this.isRunning())
            return;
        ++this.generation;
        this.csrf = '';
        Object.assign(this.state, { phase: 'idle', yearmo: '', items: [], warnings: [], error: undefined });
        this.onChange(this.state);
    }
}
