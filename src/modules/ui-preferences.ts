export type Theme = 'system' | 'light' | 'dark';
export interface UIPreferences {
    theme: Theme;
    detailWidth: number;
    detailVisible: boolean;
}
const KEY = 'autobdk.ui.v1';
export class UIPreferencesManager {
    readonly value: UIPreferences;
    constructor() {
        let saved: Partial<UIPreferences> = {};
        try {
            saved = JSON.parse(localStorage.getItem(KEY) || '{}') || {};
        }
        catch { /* Defaults handle corrupt preferences. */ }
        this.value = { theme: ['light', 'dark'].includes(saved.theme || '') ? saved.theme as Theme : 'system', detailWidth: typeof saved.detailWidth === 'number' && Number.isFinite(saved.detailWidth) ? Math.max(260, Math.min(380, saved.detailWidth)) : 300, detailVisible: saved.detailVisible !== false };
        matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => this.apply());
        this.apply();
    }
    update(changes: Partial<UIPreferences>): void {
        Object.assign(this.value, changes);
        this.apply();
        try {
            localStorage.setItem(KEY, JSON.stringify(this.value));
        }
        catch { /* Preferences remain available for this session. */ }
    }
    apply(): void {
        document.documentElement.dataset.theme = this.value.theme === 'system' ? matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light' : this.value.theme;
        document.body.classList.toggle('details-hidden', !this.value.detailVisible);
        const width = Math.max(260, Math.min(this.value.detailWidth, window.innerWidth - 640));
        document.documentElement.style.setProperty('--detail-width', `${width}px`);
        document.getElementById('detail-resizer')?.setAttribute('aria-valuenow', String(width));
        document.getElementById('detail-toggle')?.setAttribute('aria-pressed', String(this.value.detailVisible));
    }
}
export function setupResizer(element: HTMLElement, axis: 'x' | 'y', getValue: () => number, setValue: (value: number) => void): void {
    element.addEventListener('pointerdown', event => {
        if (event.button !== 0)
            return;
        event.preventDefault();
        const start = axis === 'x' ? event.clientX : event.clientY;
        const initial = getValue();
        element.setPointerCapture(event.pointerId);
        document.body.classList.add('resizing');
        const move = (next: PointerEvent): void => setValue(initial + start - (axis === 'x' ? next.clientX : next.clientY));
        const end = (): void => {
            element.removeEventListener('pointermove', move);
            element.removeEventListener('lostpointercapture', end);
            document.body.classList.remove('resizing');
        };
        element.addEventListener('pointermove', move);
        element.addEventListener('lostpointercapture', end);
    });
    element.addEventListener('keydown', event => {
        const increase = axis === 'x' ? 'ArrowLeft' : 'ArrowUp';
        const decrease = axis === 'x' ? 'ArrowRight' : 'ArrowDown';
        if (event.key !== increase && event.key !== decrease)
            return;
        event.preventDefault();
        setValue(getValue() + (event.key === increase ? 10 : -10));
    });
}
