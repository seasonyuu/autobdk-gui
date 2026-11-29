import { app, safeStorage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { LoginPreset, SaveLoginPresetRequest } from '../types';

interface StoredPreset {
  version: 1;
  enabled: boolean;
  method: 'phone' | 'email';
  account: string;
  encryptedPassword?: string;
}

const emptyPreset = (): StoredPreset => ({ version: 1, enabled: false, method: 'phone', account: '' });

function canEncrypt(): boolean {
  return safeStorage.isEncryptionAvailable() &&
    !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text');
}

export class LoginPresetStore {
  private get filePath(): string {
    return path.join(app.getPath('userData'), 'login-preset.json');
  }

  private read(): StoredPreset {
    try {
      const value = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as StoredPreset;
      if (value?.version !== 1 || typeof value.enabled !== 'boolean' ||
          !['phone', 'email'].includes(value.method) || typeof value.account !== 'string' ||
          (value.encryptedPassword !== undefined && typeof value.encryptedPassword !== 'string')) {
        throw new Error('Invalid preset');
      }
      return value;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return emptyPreset();
      throw new Error('登录预设读取失败，请清除预设后重新设置。');
    }
  }

  private publicPreset(value: StoredPreset): LoginPreset {
    return { enabled: value.enabled, method: value.method, account: value.account, hasPassword: Boolean(value.encryptedPassword) };
  }

  get(): LoginPreset {
    return this.publicPreset(this.read());
  }

  save(request: SaveLoginPresetRequest): LoginPreset {
    if (!request || typeof request.enabled !== 'boolean' || !['phone', 'email'].includes(request.method) ||
        typeof request.account !== 'string' || !['keep', 'clear', 'replace'].includes(request.password?.action)) {
      throw new Error('登录预设参数无效。');
    }
    const account = request.account.trim();
    if (account.length > 320 || (request.enabled && !account)) throw new Error('请填写登录账号。');
    if (account && (request.method === 'phone' ? !/^1\d{10}$/.test(account) : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(account))) {
      throw new Error(request.method === 'phone' ? '请输入 11 位中国大陆手机号。' : '请输入有效邮箱。');
    }
    const previous = this.read();
    const next: StoredPreset = { version: 1, enabled: request.enabled, method: request.method, account };
    if (request.password.action === 'keep' && previous.method === request.method && previous.account === account) {
      next.encryptedPassword = previous.encryptedPassword;
    }
    if (request.password.action === 'replace') {
      if (typeof request.password.value !== 'string' || !request.password.value || request.password.value.length > 4096 || !account) {
        throw new Error('请填写账号和有效密码。');
      }
      if (!canEncrypt()) throw new Error('系统安全存储不可用，请清空密码输入后仅保存账号。');
      try {
        next.encryptedPassword = safeStorage.encryptString(request.password.value).toString('base64');
      } catch {
        throw new Error('密码加密失败，请清空密码输入后仅保存账号。');
      }
    }
    const temporaryPath = `${this.filePath}.${randomUUID()}.tmp`;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(temporaryPath, JSON.stringify(next), { mode: 0o600, flag: 'wx' });
      fs.renameSync(temporaryPath, this.filePath);
    } catch {
      throw new Error('登录预设保存失败，请检查本地存储权限后重试。');
    } finally {
      try { fs.rmSync(temporaryPath, { force: true }); } catch { /* A failed cleanup must not expose file paths. */ }
    }
    return this.publicPreset(next);
  }

  clear(): LoginPreset {
    try {
      fs.rmSync(this.filePath, { force: true });
      return this.publicPreset(emptyPreset());
    } catch {
      throw new Error('登录预设清除失败，请检查本地存储权限后重试。');
    }
  }

  forAutofill(): { method: 'phone' | 'email'; account: string; password?: string } | null {
    const value = this.read();
    if (!value.enabled || !value.account) return null;
    let password: string | undefined;
    if (value.encryptedPassword) {
      try {
        if (!canEncrypt()) throw new Error('Unavailable');
        password = safeStorage.decryptString(Buffer.from(value.encryptedPassword, 'base64'));
      } catch {
        throw new Error('已保存密码暂时无法解密，请手动登录或重新设置密码。');
      }
    }
    return { method: value.method, account: value.account, password };
  }
}

export const loginPresetStore = new LoginPresetStore();
