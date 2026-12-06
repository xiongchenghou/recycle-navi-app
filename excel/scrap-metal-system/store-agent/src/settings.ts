/**
 * 店舗アプリがつなぐ先。🔴 正式は 1 つだけ（https://api.recycle-navi.co.jp/api）。
 * 開発のときだけ環境変数 STORE_APP_API_BASE で手元の後端（localhost / 127.0.0.1 / [::1]）へ向けてよい。
 * それ以外の宛先へは端末の鍵を送らない。
 */
export const PRODUCTION_API = 'https://api.recycle-navi.co.jp/api';
export const UI_PORT = 47820;

export interface AppSettings {
  apiBase: string;
  production: boolean;
  uiPort: number;
}

export class SettingsError extends Error {}

export function appSettings(env: NodeJS.ProcessEnv = process.env): AppSettings {
  const raw = env.STORE_APP_API_BASE?.trim();
  const uiPort = env.STORE_APP_UI_PORT ? Number(env.STORE_APP_UI_PORT) : UI_PORT;
  if (!Number.isInteger(uiPort) || uiPort < 1024 || uiPort > 65535) {
    throw new SettingsError('STORE_APP_UI_PORT は 1024〜65535 の数字にしてください');
  }
  if (!raw || raw.replace(/\/+$/, '') === PRODUCTION_API) {
    return { apiBase: PRODUCTION_API, production: true, uiPort };
  }
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new SettingsError('STORE_APP_API_BASE の形が違います');
  }
  if (!['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) || !['http:', 'https:'].includes(u.protocol)
    || u.username || u.password) {
    throw new SettingsError('STORE_APP_API_BASE は手元の試験用の後端（localhost）だけです。正式は指定しないでください');
  }
  return { apiBase: raw.replace(/\/+$/, ''), production: false, uiPort };
}
