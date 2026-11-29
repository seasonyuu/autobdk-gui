export const XINRENXINSHI_LOGIN_ORIGIN = 'https://e.xinrenxinshi.com';

// Self-contained so the same check can run inside the isolated login document.
export function isLoginPresetUrl(targetUrl: string): boolean {
  try {
    const url = new URL(targetUrl);
    return url.origin === 'https://s.xinrenxinshi.com' &&
      ['/sso/login', '/sso/login.html'].includes(url.pathname) &&
      url.searchParams.get('appId') === 'app-employee' && !url.hash;
  } catch {
    return false;
  }
}

export function isAllowedWebViewUrl(targetUrl: string): boolean {
  try {
    return new URL(targetUrl).origin === XINRENXINSHI_LOGIN_ORIGIN || isLoginPresetUrl(targetUrl);
  } catch {
    return false;
  }
}
