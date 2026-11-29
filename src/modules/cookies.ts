import type { CookieList, IpcResult } from '../types';
import { escapeHtml } from '../utils/dom';
import { iconSvg } from '../utils/icons';

/**
 * Cookie 管理器
 * 负责 Cookie 的查看、删除和管理
 */
export class CookieManager {
  constructor(
    private confirmAction: (title: string, message: string, confirmText?: string) => Promise<boolean> = async () => true,
    private notify: (title: string, message: string, type?: 'info' | 'success' | 'warning' | 'error') => void = () => undefined
  ) {}

  /**
   * 渲染 Cookie 树形结构
   */
  renderCookieTree(cookies: CookieList, container: HTMLElement): void {
    if (!cookies || cookies.length === 0) {
      container.innerHTML = '<div class="cookie-display-empty">暂无 Cookie</div>';
      return;
    }

    // Group cookies by domain
    const domainMap = new Map<string, CookieList>();
    cookies.forEach((cookie) => {
      const domain = cookie.domain || '';
      if (!domainMap.has(domain)) {
        domainMap.set(domain, []);
      }
      domainMap.get(domain)?.push(cookie);
    });

    // Build tree HTML
    const treeHTML = Array.from(domainMap.entries())
      .map(([domain, domainCookies]) => {
        const cookieItems = domainCookies
          .map((cookie) => {
            const expiresText = cookie.expirationDate
              ? new Date(cookie.expirationDate * 1000).toLocaleString()
              : 'Session';
            const cookiePath = cookie.path || '/';

            return `
            <li class="cookie-item" data-cookie-name="${escapeHtml(cookie.name)}" data-cookie-domain="${escapeHtml(domain)}" data-cookie-path="${escapeHtml(cookiePath)}">
              <div class="cookie-item-content">
                <div class="cookie-item-name">${escapeHtml(cookie.name)}</div>
                <div class="cookie-item-value">${escapeHtml(cookie.value)}</div>
                <div class="cookie-item-meta">
                  Path: ${escapeHtml(cookiePath)} |
                  Expires: ${expiresText} |
                  ${cookie.secure ? `${iconSvg('shield', 'ui-icon cookie-meta-icon')} Secure` : ''}
                  ${cookie.httpOnly ? `${iconSvg('shield', 'ui-icon cookie-meta-icon')} HttpOnly` : ''}
                  ${cookie.sameSite ? `SameSite: ${cookie.sameSite}` : ''}
                </div>
              </div>
              <button class="cookie-item-delete" data-cookie-name="${escapeHtml(cookie.name)}" data-cookie-domain="${escapeHtml(domain)}" data-cookie-path="${escapeHtml(cookiePath)}">删除</button>
            </li>
          `;
          })
          .join('');

        return `
        <li>
          <button class="cookie-domain" aria-expanded="true" data-domain="${escapeHtml(domain)}">
            <span class="cookie-domain-toggle">${iconSvg('chevron-down', 'ui-icon cookie-toggle-icon')}</span>
            <span class="cookie-domain-name">${escapeHtml(domain)}</span>
            <span class="cookie-domain-count">(${domainCookies.length})</span>
          </button>
          <ul class="cookie-items">
            ${cookieItems}
          </ul>
        </li>
      `;
      })
      .join('');

    container.innerHTML = `<ul class="cookie-tree">${treeHTML}</ul>`;

    // Add toggle handlers for domains
    container.querySelectorAll('.cookie-domain').forEach((domainEl) => {
      domainEl.addEventListener('click', () => {
        const toggle = domainEl.querySelector('.cookie-domain-toggle');
        const items = domainEl.nextElementSibling as HTMLElement;

        if (items.classList.contains('collapsed')) {
          items.classList.remove('collapsed');
          domainEl.setAttribute('aria-expanded', 'true');
          if (toggle) toggle.innerHTML = iconSvg('chevron-down', 'ui-icon cookie-toggle-icon');
        } else {
          items.classList.add('collapsed');
          domainEl.setAttribute('aria-expanded', 'false');
          if (toggle) toggle.innerHTML = iconSvg('chevron-right', 'ui-icon cookie-toggle-icon');
        }
      });
    });

    // Add delete handlers for individual cookies
    container.querySelectorAll('.cookie-item-delete').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const name = btn.getAttribute('data-cookie-name');
        const domain = btn.getAttribute('data-cookie-domain');
        const path = btn.getAttribute('data-cookie-path');

        if (!name || !domain || !path) {
          console.warn('Cookie delete skipped: missing cookie identity attributes');
          this.notify('删除失败', 'Cookie 信息不完整。', 'error');
          return;
        }

        const confirmed = await this.confirmAction(
          '删除 Cookie',
          `确定要删除 Cookie "${name}" 吗？`,
          '删除'
        );
        if (!confirmed) return;

        const result = await window.electronAPI?.deleteCookieFromFile?.(
          name,
          domain,
          path
        );

        if (result?.success) {
          console.log('Cookie deleted from file:', name);
          // Refresh the display
          const cookies = await window.electronAPI?.loadCookies?.();
          this.renderCookieTree(cookies || [], container);
        } else {
          this.notify('删除失败', result?.error || 'Unknown error', 'error');
        }
      });
    });
  }

  /**
   * 清空所有 Cookies
   */
  async clearAll(): Promise<IpcResult> {
    const result = await window.electronAPI?.clearCookiesFile?.();

    if (result?.success) {
      console.log('Cookie file cleared successfully');
      return { success: true };
    } else {
      console.error('Failed to clear cookie file:', result?.error);
      return { success: false, error: result?.error || 'Unknown error' };
    }
  }

  /**
   * 加载所有 Cookies
   */
  async loadAll(): Promise<CookieList> {
    const cookies = await window.electronAPI?.loadCookies?.();
    return cookies || [];
  }
}
