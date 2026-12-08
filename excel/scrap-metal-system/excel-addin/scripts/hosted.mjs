// 正式版（網上に置いて 1 台ずつ登録・大王 11-20）と本機版（外出 Mac・local-host/server.mjs）の切り替え。
// 違いは構築時だけ: office.js をどこから読むか・後端の住所。画面と逻辑は同じ 1 本。
//   本機版: /office/office.js（本機小服務の写し）・/api（本機小服務が転送）
//   正式版: 微軟 CDN の office.js・VITE_API_BASE（https の絶対住所。CORS は後端 CORS_ORIGINS に配信元を追記）
export const OFFICE_CDN = 'https://appsforoffice.microsoft.com/lib/1/hosted/office.js';
export const LOCAL_OFFICE = '/office/office.js';

/** VITE_HOSTED=1 のときだけ正式版 */
export function isHosted(env = process.env) {
  return env.VITE_HOSTED === '1';
}

/** 正式版の構築に要る値が揃っているか。足りなければ理由（空なら OK） */
export function hostedEnvProblems(env = process.env) {
  if (!isHosted(env)) return [];
  const out = [];
  const api = env.VITE_API_BASE ?? '';
  if (!/^https:\/\/[^/]+\/.+/.test(api)) out.push(`VITE_API_BASE は https の絶対住所で（例 https://api.recycle-navi.co.jp/api）。今: ${api || '(空)'}`);
  // 商品選択（picker.html）は Web の api/client.ts をそのまま使う → そちらの住所 VITE_API_URL も同じにする
  if ((env.VITE_API_URL ?? '') !== api) out.push(`VITE_API_URL（商品選択が使う）を VITE_API_BASE と同じに。今: ${env.VITE_API_URL || '(空)'}`);
  return out;
}

/** html の office.js の読み先を差し替える（dialog.html は document.write の文字列の中にある・そこも同じ文字列） */
export function officeJsHtml(html, hosted) {
  if (!hosted) return html;
  return html.split(LOCAL_OFFICE).join(OFFICE_CDN);
}

/** vite の plugin: 正式版の構築では office.js を CDN へ・値が足りなければ構築を止める */
export function hostedPlugin(env = process.env) {
  const hosted = isHosted(env);
  return {
    name: 'excel-addin-hosted',
    buildStart() {
      const bad = hostedEnvProblems(env);
      if (bad.length) throw new Error(`正式版の構築を止めました:\n  ${bad.join('\n  ')}`);
    },
    transformIndexHtml(html) { return officeJsHtml(html, hosted); },
  };
}
