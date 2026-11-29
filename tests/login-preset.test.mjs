import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
async function loadModule(entry, overrides = {}) {
  const { outputFiles } = await build({ entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs', write: false, external: ['electron'] });
  const module = { exports: {} };
  vm.runInNewContext(outputFiles[0].text, {
    module, exports: module.exports, Buffer, URL, ...overrides.globals,
    process: { platform: overrides.platform || process.platform },
    require: name => overrides[name] || require(name),
  });
  return module.exports;
}

async function storeFixture(t, platform) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'autobdk-preset-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  let available = true;
  let backend = 'gnome_libsecret';
  let decryptionFails = false;
  let writeFails = false;
  const safeStorage = {
    isEncryptionAvailable: () => available,
    getSelectedStorageBackend: () => backend,
    encryptString: value => Buffer.from([...Buffer.from(value)].map(byte => byte ^ 0xaa)),
    decryptString: value => {
      if (decryptionFails) throw new Error('secret diagnostic');
      return Buffer.from([...value].map(byte => byte ^ 0xaa)).toString();
    },
  };
  const mockedFs = { ...fs, renameSync: (...args) => {
    if (writeFails) throw new Error('private file path');
    return fs.renameSync(...args);
  } };
  const { LoginPresetStore } = await loadModule('src/main-lib/login-preset-store.ts', {
    electron: { app: { getPath: () => directory }, safeStorage }, 'node:fs': mockedFs, platform,
  });
  return {
    store: new LoginPresetStore(), restart: () => new LoginPresetStore(),
    filename: path.join(directory, 'login-preset.json'), directory,
    unavailable: () => { available = false; },
    basicText: () => { backend = 'basic_text'; },
    breakDecryption: () => { decryptionFails = true; },
    breakWrite: () => { writeFails = true; },
  };
}

const request = (overrides = {}) => ({ enabled: true, method: 'phone', account: '13800000000', password: { action: 'replace', value: 'dummy<&"password' }, ...overrides });

test('preset starts disabled, survives restart and exposes only password presence', async t => {
  const f = await storeFixture(t);
  assert.equal(f.store.get().enabled, false);
  const saved = f.store.save(request());
  assert.equal(saved.hasPassword, true);
  assert.deepEqual(Object.keys(saved).sort(), ['account', 'enabled', 'hasPassword', 'method']);
  const disk = fs.readFileSync(f.filename, 'utf8');
  assert.equal(disk.includes('dummy'), false);
  assert.equal(f.restart().forAutofill().password, request().password.value);
  assert.equal(fs.statSync(f.filename).mode & 0o777, 0o600);
});

test('keep, replace, clear and account/method changes handle passwords explicitly', async t => {
  const { store } = await storeFixture(t);
  store.save(request());
  store.save(request({ password: { action: 'keep' } }));
  assert.equal(store.forAutofill().password, request().password.value);
  store.save(request({ password: { action: 'replace', value: 'new dummy' } }));
  assert.equal(store.forAutofill().password, 'new dummy');
  store.save(request({ account: '13900000000', password: { action: 'keep' } }));
  assert.equal(store.get().hasPassword, false);
  store.save(request());
  store.save(request({ method: 'email', account: 'fixture@example.invalid', password: { action: 'keep' } }));
  assert.equal(store.get().hasPassword, false);
  store.save(request());
  store.save(request({ password: { action: 'clear' } }));
  assert.equal(store.get().hasPassword, false);
  store.save(request({ enabled: false }));
  assert.equal(store.forAutofill(), null);
  assert.equal(store.clear().enabled, false);
  assert.equal(store.get().account, '');
});

test('unavailable encryption and Linux basic_text allow account-only configuration', async t => {
  for (const failure of ['unavailable', 'basicText']) {
    const f = await storeFixture(t, 'linux');
    f[failure]();
    assert.throws(() => f.store.save(request()), /仅保存账号/);
    assert.equal(f.store.save(request({ password: { action: 'clear' } })).hasPassword, false);
  }
});

test('failed atomic replacement preserves old preset and removes temporary file', async t => {
  const f = await storeFixture(t);
  f.store.save(request());
  const before = fs.readFileSync(f.filename, 'utf8');
  f.breakWrite();
  assert.throws(() => f.store.save(request({ account: '13900000000' })), /保存失败/);
  assert.equal(fs.readFileSync(f.filename, 'utf8'), before);
  assert.deepEqual(fs.readdirSync(f.directory), ['login-preset.json']);
});

test('corrupt settings can be cleared and decrypt failure does not disclose details', async t => {
  const f = await storeFixture(t);
  fs.writeFileSync(f.filename, '{broken');
  assert.throws(() => f.store.get(), /读取失败/);
  f.store.clear();
  f.store.save(request());
  f.breakDecryption();
  assert.throws(() => f.store.forAutofill(), /暂时无法解密/);
  assert.equal(f.store.get().hasPassword, true);
  for (const invalid of [null, request({ method: 'other' }), request({ account: '' }), request({ password: { action: 'replace', value: 42 } })]) {
    assert.throws(() => f.store.save(invalid));
  }
});

test('only employee SSO login pages in the owning mobile WebView qualify', async () => {
  const { isLoginPresetTarget } = await loadModule('src/main-lib/login-autofill.ts');
  const owner = {}, session = {};
  const validUrl = 'https://s.xinrenxinshi.com/sso/login.html?source=mob&appId=app-employee';
  const target = { isDestroyed: () => false, getType: () => 'webview', hostWebContents: owner, session, getURL: () => validUrl };
  assert.equal(isLoginPresetTarget(target, owner, session), true);
  assert.equal(isLoginPresetTarget(target, {}, session), false);
  assert.equal(isLoginPresetTarget(target, owner, {}), false);
  assert.equal(isLoginPresetTarget(undefined, owner, session), false);
  for (const url of [validUrl.replace('https:', 'http:'), validUrl.replace('.com/', '.com.evil.invalid/'), validUrl.replace('login.html', 'register'), validUrl.replace('login.html', 'forget-password'), validUrl.replace('app-employee', 'app-admin'), validUrl + '#reset']) {
    assert.equal(isLoginPresetTarget({ ...target, getURL: () => url }, owner, session), false, url);
  }
});

test('all WebView opening paths register handlers before loading and prefill after DOM ready', async () => {
  const applied = [];
  const webviews = [];
  let nextId = 0;
  const container = {
    style: {},
    appendChild(view) {
      assert.ok(view.listeners['dom-ready']);
      assert.ok(view.listeners['will-navigate']);
      view.attached = true;
    },
  };
  class FakeWebView {
    listeners = {};
    attributes = {};
    idNumber = ++nextId;
    ready = false;
    url = '';
    classList = { add() {}, remove() {} };
    setAttribute(key, value) { this.attributes[key] = value; }
    addEventListener(name, fn) { this.listeners[name] = fn; }
    getURL() { assert.ok(this.ready, 'getURL must wait for dom-ready'); return this.url; }
    getWebContentsId() { return this.idNumber; }
    getBoundingClientRect() { return { width: 412, height: 700 }; }
    setUserAgent() {}
    remove() {}
    loadURL(url) { this.url = url; }
    domReady(url) { this.ready = true; this.url = url; this.listeners['dom-ready'](); }
  }
  const { WebViewManager } = await loadModule('src/modules/webview.ts', { globals: {
    document: { createElement: () => { const view = new FakeWebView(); webviews.push(view); return view; } },
    ResizeObserver: class { observe() {} disconnect() {} },
    console: { log() {}, warn() {}, error() {} },
    window: { electronAPI: {
      enableDeviceEmulation() {}, startCookieMonitoring() {},
      applyLoginPreset: async id => { applied.push(id); return { success: true, data: 'filled' }; },
    } },
  } });
  const manager = new WebViewManager(container);
  const loginUrl = 'https://s.xinrenxinshi.com/sso/login.html?appId=app-employee';
  manager.showLoginPage();
  manager.showLoginPage(); // Reopening while the initial document is still loading.
  assert.equal(webviews.length, 1);
  assert.equal(applied.length, 0);
  webviews[0].domReady('https://e.xinrenxinshi.com/');
  assert.equal(applied.length, 0);
  webviews[0].domReady(loginUrl);
  assert.deepEqual(applied, [1]);
  // A failed session check calls showLoginPage again while the user is filling out SSO.
  manager.showLoginPage();
  assert.equal(manager.getWebView(), webviews[0]);
  assert.equal(webviews[0].getURL(), loginUrl, 'session checks must preserve the active SSO form');
  manager.destroy();
  manager.showLoginPage();
  assert.equal(webviews[1].src, 'https://e.xinrenxinshi.com/');
  webviews[1].domReady(loginUrl);
  manager.destroy();
  manager.create();
  webviews[2].domReady(loginUrl);
  assert.deepEqual(applied, [1, 2, 3]);
  let blocked = false;
  webviews[2].listeners['will-navigate']({ url: loginUrl, preventDefault() { blocked = true; } });
  assert.equal(blocked, false);
  webviews[2].listeners['will-navigate']({ url: 'https://untrusted.invalid', preventDefault() { blocked = true; } });
  assert.equal(blocked, true);
  manager.destroy();
});
