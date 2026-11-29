import { ipcMain, webContents, session } from 'electron';
import type { IpcMainEvent, IpcMainInvokeEvent } from 'electron';
import { cookieStore } from './cookie-store';
import { loginPresetStore } from './login-preset-store';
import { isLoginPresetTarget, loginAutofillScript } from './login-autofill';
import {
  common,
  getAttendanceRecordList,
  getAttendanceRecordByDate,
  getApproveBdkFlow,
  newSignAgain,
  startAttendanceApproval,
} from '../api';
import type {
  ApproveBdkFlowResult,
  AttendanceApprovalRequest,
  AttendanceApprovalResult,
  AttendanceRecordDetailResult,
  AttendanceRecordsResult,
  CookieList,
  IpcResult,
  LoginPreset,
  SaveLoginPresetRequest,
  LoginAutofillStatus,
  NewSignAgainResult,
  VerifyCookiesResult,
} from '../types';

const toIpcError = (error: unknown): string => {
  return error instanceof Error ? error.message : String(error);
};

const UNAUTHORIZED_IPC_ERROR = 'Unauthorized IPC sender';
const rendererDevServerUrl = process.env.VITE_DEV_SERVER_URL;

const isTrustedIpcSender = (event: IpcMainEvent | IpcMainInvokeEvent): boolean => {
  const frameUrl = event.senderFrame?.url;
  if (!frameUrl) return false;

  try {
    const parsedUrl = new URL(frameUrl);

    if (rendererDevServerUrl) {
      return parsedUrl.origin === new URL(rendererDevServerUrl).origin;
    }

    return parsedUrl.protocol === 'file:' && parsedUrl.pathname.endsWith('/renderer/index.html');
  } catch {
    return false;
  }
};

const logRejectedIpcSender = (channel: string, event: IpcMainEvent | IpcMainInvokeEvent): void => {
  console.warn('Rejected IPC sender:', channel, event.senderFrame?.url || 'unknown');
};

const registerTrustedIpcOn = <Args extends unknown[]>(
  channel: string,
  listener: (event: IpcMainEvent, ...args: Args) => void
): void => {
  ipcMain.on(channel, (event, ...args) => {
    if (!isTrustedIpcSender(event)) {
      logRejectedIpcSender(channel, event);
      return;
    }

    listener(event, ...(args as Args));
  });
};

const registerTrustedIpcHandle = <Args extends unknown[], Result>(
  channel: string,
  listener: (event: IpcMainInvokeEvent, ...args: Args) => Promise<Result> | Result
): void => {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!isTrustedIpcSender(event)) {
      logRejectedIpcSender(channel, event);
      return { success: false, error: UNAUTHORIZED_IPC_ERROR };
    }

    return listener(event, ...(args as Args));
  });
};

export function registerIpcHandlers() {
  registerTrustedIpcHandle('get-login-preset', (): IpcResult<LoginPreset> => {
    try { return { success: true, data: loginPresetStore.get() }; }
    catch (error) { return { success: false, error: toIpcError(error) }; }
  });
  registerTrustedIpcHandle('save-login-preset', (_event, request: SaveLoginPresetRequest): IpcResult<LoginPreset> => {
    try { return { success: true, data: loginPresetStore.save(request) }; }
    catch (error) { return { success: false, error: toIpcError(error) }; }
  });
  registerTrustedIpcHandle('clear-login-preset', (): IpcResult<LoginPreset> => {
    try { return { success: true, data: loginPresetStore.clear() }; }
    catch (error) { return { success: false, error: toIpcError(error) }; }
  });
  registerTrustedIpcHandle('apply-login-preset', async (event, id: number): Promise<IpcResult<LoginAutofillStatus>> => {
    const target = Number.isInteger(id) ? webContents.fromId(id) : undefined;
    if (event.senderFrame !== event.sender.mainFrame ||
        !isLoginPresetTarget(target, event.sender, session.fromPartition('persist:mobile'))) {
      return { success: true, data: 'skipped' };
    }
    let values;
    try { values = loginPresetStore.forAutofill(); }
    catch (error) { return { success: false, error: toIpcError(error) }; }
    if (!values) return { success: true, data: 'skipped' };
    try {
      const status: LoginAutofillStatus = await target.executeJavaScriptInIsolatedWorld(1001, [{ code: loginAutofillScript(values) }]);
      return { success: true, data: status };
    } catch {
      return { success: false, error: '登录预填未完成，可手动填写账号和密码。' };
    }
  });

  // ==================== Device Emulation ====================
  
  registerTrustedIpcOn('enable-device-emulation', (_event, webContentsId: number, width?: number, height?: number) => {
    try {
      const wc = webContents.fromId(webContentsId);
      if (wc) {
        const viewportWidth = width || 412;
        const viewportHeight = height || 600;

        if (!wc.debugger.isAttached()) {
          wc.debugger.attach('1.3');
        }

        wc.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {
          width: viewportWidth,
          height: viewportHeight,
          deviceScaleFactor: 2.625,
          mobile: true,
          screenWidth: viewportWidth,
          screenHeight: viewportHeight,
        });

        wc.debugger.sendCommand('Emulation.setTouchEmulationEnabled', {
          enabled: true,
          maxTouchPoints: 5,
        });

        console.log('Device emulation enabled via CDP', `(${viewportWidth}x${viewportHeight})`);
      }
    } catch (error) {
      console.error('Failed to enable device emulation:', error);
    }
  });

  // ==================== Cookie Management ====================

  registerTrustedIpcOn('save-cookies', (_event, cookies: CookieList) => {
    cookieStore.save(cookies);
  });

  registerTrustedIpcHandle('load-cookies', async (): Promise<CookieList> => {
    return cookieStore.load();
  });

  registerTrustedIpcOn('start-cookie-monitoring', (event, webContentsId: number) => {
    try {
      const wc = webContents.fromId(webContentsId);
      if (wc) {
        const webviewSession = wc.session;

        webviewSession.cookies.addListener('changed', async () => {
          const allCookies = await webviewSession.cookies.get({});
          
          if (cookieStore.handleCookiesChanged(allCookies)) {
            console.log('Cookies auto-saved:', allCookies.length, 'cookies');
            event.sender.send('cookies-updated');
          }
        });

        console.log('Cookie monitoring started for webContentsId:', webContentsId);
      }
    } catch (error) {
      console.error('Failed to start cookie monitoring:', error);
    }
  });

  registerTrustedIpcHandle('get-cookies', async (_event, webContentsId: number): Promise<CookieList> => {
    try {
      const wc = webContents.fromId(webContentsId);
      if (wc) {
        return await wc.session.cookies.get({});
      }
    } catch (error) {
      console.error('Failed to get cookies:', error);
    }
    return [];
  });

  registerTrustedIpcHandle('clear-cookies', async (_event, webContentsId: number): Promise<IpcResult> => {
    try {
      const wc = webContents.fromId(webContentsId);
      if (wc) {
        await wc.session.clearStorageData({ storages: ['cookies'] });
        cookieStore.clearFile();
        return { success: true };
      }
    } catch (error) {
      return { success: false, error: toIpcError(error) };
    }
    return { success: false, error: 'WebContents not found' };
  });

  registerTrustedIpcHandle('delete-cookie', async (
    _event,
    webContentsId: number,
    name: string,
    domain: string,
    path: string
  ): Promise<IpcResult> => {
    try {
      const wc = webContents.fromId(webContentsId);
      if (wc) {
        const url = `https://${domain}${path}`;
        await wc.session.cookies.remove(url, name);
        
        const allCookies = await wc.session.cookies.get({});
        cookieStore.save(allCookies);
        
        return { success: true };
      }
    } catch (error) {
      return { success: false, error: toIpcError(error) };
    }
    return { success: false, error: 'WebContents not found' };
  });

  registerTrustedIpcHandle('delete-cookie-from-file', async (
    _event,
    name: string,
    domain: string,
    path: string
  ): Promise<IpcResult> => {
    try {
      // Delete from webview session
      const webviewSession = session.fromPartition('persist:mobile');
      const url = `https://${domain}${path}`;
      await webviewSession.cookies.remove(url, name);

      // Delete from file
      cookieStore.deleteFromFile(name, domain, path);
      
      return { success: true };
    } catch (error) {
      return { success: false, error: toIpcError(error) };
    }
  });

  registerTrustedIpcHandle('clear-cookies-file', async (): Promise<IpcResult> => {
    try {
      const webviewSession = session.fromPartition('persist:mobile');
      await webviewSession.clearStorageData({ storages: ['cookies'] });
      cookieStore.clearFile();
      return { success: true };
    } catch (error) {
      return { success: false, error: toIpcError(error) };
    }
  });

  registerTrustedIpcHandle('verify-cookies', async (_event, clearOnFailure = false): Promise<VerifyCookiesResult> => {
    try {
      // 优先使用 WebView 实时 Session 中的 Cookie，避免文件被清空后拿不到最新登录态
      const webviewSession = session.fromPartition('persist:mobile');
      let cookies: CookieList = await webviewSession.cookies.get({});

      // 若 session 中为空，回退到文件缓存（如应用重启后的场景）
      if (cookies.length === 0) {
        cookies = cookieStore.load();
      } else {
        // 与文件保持同步
        cookieStore.save(cookies);
      }

      if (cookies.length === 0) {
        return { success: false, error: 'No saved cookies found' };
      }

      const cookieString = cookies
        .map((cookie) => `${cookie.name}=${cookie.value}`)
        .join('; ');

      console.log('Verifying cookies with common API...', cookies.length, 'cookies');
      const result = await common(cookieString);

      if (result && 'redirect' in result) {
        console.log('Cookie verification failed: redirect detected');
        
        if (clearOnFailure) {
          cookieStore.clearFile();
          await webviewSession.clearStorageData({ storages: ['cookies'] });
        }

        return {
          success: false,
          error: 'Authentication failed' + (clearOnFailure ? ' - cookies cleared' : '')
        };
      }

      return { success: true, data: result };
    } catch (error) {
      console.error('Failed to verify cookies:', error);
      
      if (clearOnFailure) {
        cookieStore.clearFile();
        const webviewSession = session.fromPartition('persist:mobile');
        await webviewSession.clearStorageData({ storages: ['cookies'] });
      }

      return {
        success: false,
        error: toIpcError(error)
      };
    }
  });

  // ==================== Business Logic ====================

  registerTrustedIpcHandle('get-attendance-records', async (
    _event,
    csrf: string,
    yearmo?: string
  ): Promise<AttendanceRecordsResult> => {
    try {
      const cred = cookieStore.getCredentials(csrf);
      if (!cred) return { success: false, error: 'No saved cookies found' };

      console.log('Fetching attendance records...');
      const result = await getAttendanceRecordList(cred, yearmo || '');
      return { success: true, data: result };
    } catch (error) {
      return { success: false, error: toIpcError(error) };
    }
  });

  registerTrustedIpcHandle('get-attendance-record-by-date', async (
    _event,
    csrf: string,
    date: string
  ): Promise<AttendanceRecordDetailResult> => {
    try {
      const cred = cookieStore.getCredentials(csrf);
      if (!cred) return { success: false, error: 'No saved cookies found' };

      const result = await getAttendanceRecordByDate(cred, date);
      return { success: true, data: result };
    } catch (error) {
      return { success: false, error: toIpcError(error) };
    }
  });

  registerTrustedIpcHandle('get-approve-bdk-flow', async (
    _event,
    csrf: string,
    date: string
  ): Promise<ApproveBdkFlowResult> => {
    try {
      const cred = cookieStore.getCredentials(csrf);
      if (!cred) return { success: false, error: 'No saved cookies found' };

      const result = await getApproveBdkFlow(cred, date);
      return { success: true, data: result };
    } catch (error) {
      return { success: false, error: toIpcError(error) };
    }
  });

  registerTrustedIpcHandle('new-sign-again', async (_event, csrf: string): Promise<NewSignAgainResult> => {
    try {
      const cred = cookieStore.getCredentials(csrf);
      if (!cred) return { success: false, error: 'No saved cookies found' };

      const result = await newSignAgain(cred);
      return { success: true, data: result };
    } catch (error) {
      return { success: false, error: toIpcError(error) };
    }
  });

  registerTrustedIpcHandle('start-attendance-approval', async (
    _event,
    csrf: string,
    approval: AttendanceApprovalRequest
  ): Promise<AttendanceApprovalResult> => {
    try {
      const cred = cookieStore.getCredentials(csrf);
      if (!cred) return { success: false, error: 'No saved cookies found' };

      const errorMessage = await startAttendanceApproval(cred, approval);
      
      if (errorMessage) {
        return { success: false, error: errorMessage };
      }
      return { success: true };
    } catch (error) {
      return { success: false, error: toIpcError(error) };
    }
  });
}
