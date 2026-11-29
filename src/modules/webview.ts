import { XINRENXINSHI_LOGIN_ORIGIN, isAllowedWebViewUrl, isLoginPresetUrl } from '../shared/login-policy';
const XINRENXINSHI_LOGIN_URL = `${XINRENXINSHI_LOGIN_ORIGIN}/`;

type WebViewUrlEvent = Event & {
  url?: string;
  preventDefault: () => void;
};

const toSafeUrlForLog = (targetUrl: string): string => {
  try {
    return new URL(targetUrl).origin;
  } catch {
    return 'invalid-url';
  }
};

/**
 * WebView 管理器
 * 负责创建、配置和销毁 WebView
 */
export class WebViewManager {
  private webview: Electron.WebviewTag | null = null;
  private isEnvReady = false;
  private resizeObserver: ResizeObserver | null = null;
  private resizeTimeout: number | null = null;
  private readonly mobileUserAgent =
    'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36';

  constructor(
    private container: HTMLDivElement,
    private onVisibilityChange?: (visible: boolean) => void,
    private onAutofillNotice?: (message: string) => void
  ) {}

  /**
   * 更新设备尺寸
   */
  private updateDeviceMetrics(): void {
    if (!this.webview || !this.isEnvReady) return;

    const webviewRect = this.webview.getBoundingClientRect();
    const viewportWidth = Math.max(320, Math.round(webviewRect.width));
    const viewportHeight = Math.max(480, Math.round(webviewRect.height));

    const webContentsId = this.webview.getWebContentsId();
    window.electronAPI?.enableDeviceEmulation?.(
      webContentsId,
      viewportWidth,
      viewportHeight
    );

    console.log(`Device metrics updated: ${viewportWidth}x${viewportHeight}`);
  }

  private loadLoginPageIfNeeded(): void {
    if (!this.webview || !this.isEnvReady) return;

    const currentUrl =
      typeof this.webview.getURL === 'function'
        ? this.webview.getURL()
        : this.webview.getAttribute('src');

    if (currentUrl === XINRENXINSHI_LOGIN_URL) return;

    if (typeof this.webview.loadURL === 'function') {
      this.webview.loadURL(XINRENXINSHI_LOGIN_URL);
    } else {
      this.webview.setAttribute('src', XINRENXINSHI_LOGIN_URL);
    }
  }

  /**
   * 创建并初始化 WebView
   */
  create(): void {
    if (this.webview) return; // Already created

    try {
      console.log('Creating WebView...');

      this.onVisibilityChange?.(true);

      // 确保容器可见
      this.container.style.display = 'flex';

      this.webview = document.createElement('webview');
      this.webview.id = 'mobile-webview';
      this.webview.className = 'mobile-webview';
      this.webview.setAttribute('partition', 'persist:mobile');
      // Remote login content is intentionally isolated: no Node, no preload, no disabled web security.
      this.webview.setAttribute('nodeintegration', 'false');
      this.webview.setAttribute('disablewebsecurity', 'false');
      this.webview.setAttribute('allowpopups', 'false');
      // 通过属性提前设置 UA，避免提前调用 getWebContentsId 触发错误
      this.webview.setAttribute('useragent', this.mobileUserAgent);

    } catch (err) {
      console.error('Failed to create WebView:', err);
      this.webview = null;
      this.onVisibilityChange?.(false);
      this.onAutofillNotice?.('登录页面未能创建，请重新加载。');
      return;
    }

    // Setup webview event listeners
    this.webview.addEventListener('dom-ready', () => {
      console.log('WebView loaded successfully');
      void this.applyLoginPreset();

      if (!this.isEnvReady && this.webview) {
        this.webview.setUserAgent(this.mobileUserAgent);
        console.log('UserAgent set to:', this.mobileUserAgent);

        // Mark as ready before updating metrics
        this.isEnvReady = true;

        // Get actual container dimensions and enable device emulation
        this.updateDeviceMetrics();

        // Start monitoring cookies
        const webContentsId = this.webview.getWebContentsId();
        window.electronAPI?.startCookieMonitoring?.(webContentsId);
        console.log('Cookie monitoring started');
      }
    });

    this.webview.addEventListener('did-fail-load', (event) => {
      const failure = event as Event & { errorCode?: number; isMainFrame?: boolean };
      if (failure.errorCode !== -3 && failure.isMainFrame !== false) this.onAutofillNotice?.('登录页面加载失败，请检查网络并重新加载。');
    });

    this.webview.addEventListener('will-navigate', (event) => {
      this.guardWebViewUrl(event as WebViewUrlEvent, 'navigation');
    });

    this.webview.addEventListener('new-window', (event) => {
      this.guardWebViewUrl(event as WebViewUrlEvent, 'new-window');
    });

    // Disable right-click context menu
    this.webview.addEventListener('context-menu', (e) => {
      e.preventDefault();
    });

    // Setup ResizeObserver to monitor the rendered WebView size used by device emulation.
    this.resizeObserver = new ResizeObserver(() => {
      // Debounce resize updates
      if (this.resizeTimeout !== null) {
        clearTimeout(this.resizeTimeout);
      }

      this.resizeTimeout = window.setTimeout(() => {
        this.updateDeviceMetrics();
      }, 300); // Wait 300ms after resize stops
    });

    this.webview.src = XINRENXINSHI_LOGIN_URL;
    this.container.appendChild(this.webview);
    this.resizeObserver.observe(this.webview);

    console.log('WebView created and initialized');
  }

  /**
   * 销毁 WebView
   */
  destroy(): void {
    if (!this.webview) return;

    console.log('Destroying WebView...');

    // Clean up ResizeObserver
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }

    // Clear resize timeout
    if (this.resizeTimeout !== null) {
      clearTimeout(this.resizeTimeout);
      this.resizeTimeout = null;
    }

    this.webview.remove();
    this.webview = null;
    this.isEnvReady = false;

    this.container.style.display = 'none';
    this.onVisibilityChange?.(false);
  }

  /**
   * 获取 WebView 实例
   */
  getWebView(): Electron.WebviewTag | null {
    return this.webview;
  }

  /**
   * 强制显示登录页（若未创建则创建）
   */
  showLoginPage(): void {
    if (!this.webview) {
      this.create();
      return;
    }
    if (!this.webview) return;

    // 确保容器显示
    this.container.style.display = 'flex';

    this.loadLoginPageIfNeeded();
  }

  /**
   * 检查 WebView 是否已创建
   */
  isCreated(): boolean {
    return this.webview !== null;
  }

  private async applyLoginPreset(): Promise<void> {
    const webview = this.webview;
    if (!webview || !isLoginPresetUrl(webview.getURL())) return;
    try {
      const result = await window.electronAPI.applyLoginPreset(webview.getWebContentsId());
      if (this.webview !== webview || !isLoginPresetUrl(webview.getURL())) return;
      if (!result.success) this.onAutofillNotice?.(result.error);
      else if (result.data === 'timeout') this.onAutofillNotice?.('未识别到登录表单，请手动填写账号和密码。');
    } catch {
      if (this.webview === webview) this.onAutofillNotice?.('登录预填未完成，请手动填写账号和密码。');
    }
  }

  private guardWebViewUrl(event: WebViewUrlEvent, kind: 'navigation' | 'new-window'): void {
    const targetUrl = event.url || '';
    if (isAllowedWebViewUrl(targetUrl)) return;

    event.preventDefault();
    console.warn(`Blocked WebView ${kind}:`, toSafeUrlForLog(targetUrl));
  }
}
