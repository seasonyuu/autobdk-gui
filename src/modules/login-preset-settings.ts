import type { LoginPreset, IpcResult, SaveLoginPresetRequest } from '../types';

export function initializeLoginPresetDialog(): void {
  const dialog = document.getElementById('login-preset-dialog') as HTMLDialogElement;
  const form = document.getElementById('login-preset-form') as HTMLFormElement;
  const fields = document.getElementById('login-preset-fields') as HTMLFieldSetElement;
  const enabled = document.getElementById('login-preset-enabled') as HTMLInputElement;
  const method = document.getElementById('login-preset-method') as HTMLSelectElement;
  const account = document.getElementById('login-preset-account') as HTMLInputElement;
  const accountLabel = document.getElementById('login-preset-account-label') as HTMLElement;
  const password = document.getElementById('login-preset-password') as HTMLInputElement;
  const passwordStatus = document.getElementById('login-preset-password-status') as HTMLElement;
  const clearPassword = document.getElementById('login-preset-clear-password') as HTMLButtonElement;
  const passwordConfirmDialog = document.getElementById('login-password-confirm-dialog') as HTMLDialogElement;
  const clear = document.getElementById('login-preset-clear') as HTMLButtonElement;
  const save = document.getElementById('login-preset-save') as HTMLButtonElement;
  const close = document.getElementById('login-preset-close') as HTMLButtonElement;
  const menu = document.getElementById('login-preset-menu-item') as HTMLButtonElement;
  const message = document.getElementById('login-preset-message') as HTMLElement;
  let saved: LoginPreset;
  let passwordAction: 'keep' | 'clear' = 'keep';
  let busy = false;

  function showMessage(text: string, error = false): void {
    message.textContent = text;
    message.classList.toggle('error', error);
  }

  function updateFields(): void {
    const isPhone = method.value === 'phone';
    accountLabel.textContent = isPhone ? '手机号（+86）' : '邮箱';
    account.type = isPhone ? 'tel' : 'email';
    account.placeholder = isPhone ? '请输入 11 位手机号' : '请输入邮箱';
    account.required = enabled.checked;
    const identityChanged = saved && (saved.method !== method.value || saved.account !== account.value.trim());
    if (identityChanged) passwordAction = 'clear';
    const keepingPassword = saved?.hasPassword && passwordAction === 'keep';
    password.placeholder = keepingPassword ? '留空保留已保存密码' : '可留空，登录时手动填写';
    passwordStatus.textContent = keepingPassword ? '已保存密码。输入新密码可替换。' :
      saved?.hasPassword ? '保存设置后将清除旧密码，可输入新密码。' : '密码通过系统安全存储加密保存在本机。';
    clearPassword.hidden = !saved?.hasPassword || passwordAction === 'clear';
  }

  function populate(value: LoginPreset): void {
    saved = value;
    enabled.checked = value.enabled;
    method.value = value.method;
    account.value = value.account;
    password.value = '';
    passwordAction = 'keep';
    updateFields();
  }

  async function run(operation: () => Promise<IpcResult<LoginPreset>>, success: string): Promise<void> {
    busy = true;
    fields.disabled = save.disabled = clear.disabled = close.disabled = true;
    try {
      const result = await operation();
      if (!result.success || !result.data) {
        showMessage(result.error || '登录预设操作失败，请重试。', true);
        return;
      }
      populate(result.data);
      showMessage(success);
    } catch {
      showMessage('登录预设操作失败，请重试。', true);
    } finally {
      busy = false;
      fields.disabled = save.disabled = clear.disabled = close.disabled = false;
    }
  }

  menu.addEventListener('click', () => {
    document.getElementById('settings-dropdown')?.classList.add('hidden');
    populate({ enabled: false, method: 'phone', account: '', hasPassword: false });
    showMessage('正在读取登录预设…');
    dialog.showModal();
    void run(() => window.electronAPI.getLoginPreset(), '设置会在下次打开登录页时生效。');
  });
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    if (passwordConfirmDialog.open) passwordConfirmDialog.close('cancel');
    password.value = '';
    menu.focus();
  });
  method.addEventListener('change', updateFields);
  account.addEventListener('input', updateFields);
  enabled.addEventListener('change', updateFields);
  clearPassword.addEventListener('click', () => {
    if (busy || passwordConfirmDialog.open) return;
    passwordConfirmDialog.returnValue = 'cancel';
    passwordConfirmDialog.showModal();
  });
  passwordConfirmDialog.addEventListener('close', () => {
    if (passwordConfirmDialog.returnValue !== 'confirm' || !dialog.open) return;
    passwordAction = 'clear';
    password.value = '';
    updateFields();
    showMessage('点击保存设置后清除密码。');
    password.focus();
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (busy) return;
    const request: SaveLoginPresetRequest = {
      enabled: enabled.checked,
      method: method.value as 'phone' | 'email',
      account: account.value,
      password: password.value ? { action: 'replace', value: password.value } : { action: passwordAction },
    };
    void run(() => window.electronAPI.saveLoginPreset(request), '登录预设已保存，下次打开登录页时生效。');
  });
  clear.addEventListener('click', () => {
    void run(() => window.electronAPI.clearLoginPreset(), '登录预设已清除。');
  });
}
