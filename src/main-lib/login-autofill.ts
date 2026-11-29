import type { WebContents } from 'electron';
import type { LoginAutofillStatus } from '../types';
import { isLoginPresetUrl } from '../shared/login-policy';

interface AutofillValues {
  method: 'phone' | 'email';
  account: string;
  password?: string;
}

export function isLoginPresetTarget(target: WebContents | undefined, owner: WebContents, mobileSession: Electron.Session): target is WebContents {
  return Boolean(target && !target.isDestroyed() && target.getType() === 'webview' &&
    target.hostWebContents === owner && target.session === mobileSession && isLoginPresetUrl(target.getURL()));
}

// This function is serialized into an isolated world. Keep all DOM helpers local.
export function fillLoginForm(preset: AutofillValues, isLoginUrl: (url: string) => boolean): Promise<LoginAutofillStatus> {
  const state = window as Window & { autobdkLoginPresetApplied?: boolean };
  if (!isLoginUrl(location.href) || state.autobdkLoginPresetApplied) return Promise.resolve('skipped');
  state.autobdkLoginPresetApplied = true;

  return new Promise((resolve) => {
    let finished = false;
    let switchedMethod = false;
    let switchedPassword = false;
    const visible = (element: HTMLElement): boolean => element.getClientRects().length > 0 &&
      getComputedStyle(element).visibility !== 'hidden';
    const inputs = (selector: string): HTMLInputElement[] =>
      Array.from(document.querySelectorAll<HTMLInputElement>(selector)).filter(e => visible(e) && !e.disabled && !e.readOnly);
    const finish = (status: LoginAutofillStatus): void => {
      if (finished) return;
      finished = true;
      observer.disconnect();
      clearTimeout(timeout);
      document.removeEventListener('input', onUserInput, true);
      document.removeEventListener('pointerdown', onUserInput, true);
      document.removeEventListener('keydown', onUserInput, true);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('hashchange', onPageHide);
      window.removeEventListener('popstate', onPageHide);
      resolve(status);
    };
    const onUserInput = (event: Event): void => { if (event.isTrusted) finish('cancelled'); };
    const onPageHide = (): void => finish('cancelled');
    const setInput = (input: HTMLInputElement, value: string): void => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const attempt = (): void => {
      if (finished) return;
      if (!isLoginUrl(location.href)) return finish('cancelled');
      // Respect existing user/browser input, including edits made before this script arrived.
      if (inputs('input[name="mobile"], input[name="email"], input[type="password"]').some(e => e.value)) {
        return finish('cancelled');
      }
      const label = preset.method === 'phone' ? '手机号' : '邮箱';
      const tabs = Array.from(document.querySelectorAll<HTMLElement>('.xin-flex-tabs-item')).filter(visible);
      const tab = tabs.find(e => e.querySelector('.label-f')?.textContent?.trim() === label);
      if (!tab) return;
      if (!tab.classList.contains('active')) {
        if (!switchedMethod) { switchedMethod = true; tab.click(); }
        return;
      }
      const accountInputs = inputs(`input[name="${preset.method === 'phone' ? 'mobile' : 'email'}"]`);
      if (accountInputs.length !== 1) return;
      const passwordInputs = inputs('input[type="password"]');
      if (preset.password && passwordInputs.length !== 1) {
        const switches = Array.from(document.querySelectorAll<HTMLElement>('a, button, span, div'))
          .filter(e => visible(e) && e.textContent?.trim() === '密码登录' && e.children.length === 0);
        if (switches.length === 1 && !switchedPassword) {
          switchedPassword = true;
          switches[0].click();
        }
        return;
      }
      // Stop observing before dispatching events so our own input cannot start another fill.
      observer.disconnect();
      try {
        setInput(accountInputs[0], preset.account);
        if (preset.password && isLoginUrl(location.href)) setInput(passwordInputs[0], preset.password);
        finish('filled');
      } catch {
        finish('timeout');
      }
    };
    const observer = new MutationObserver(attempt);
    const timeout = setTimeout(() => finish('timeout'), 10000);
    observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true });
    document.addEventListener('input', onUserInput, true);
    document.addEventListener('pointerdown', onUserInput, true);
    document.addEventListener('keydown', onUserInput, true);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('hashchange', onPageHide);
    window.addEventListener('popstate', onPageHide);
    attempt();
  });
}

export function loginAutofillScript(values: AutofillValues): string {
  return `(${fillLoginForm.toString()})(${JSON.stringify(values)}, ${isLoginPresetUrl.toString()})`;
}
