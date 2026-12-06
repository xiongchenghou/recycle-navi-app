import type { BrandingResponse } from '../api/auth';

/**
 * 社名・標語・ロゴ（公開端点 `/auth/branding`）のこの端末での控え。
 *
 * <p>ログイン画面（AuthShell）と PC のナビ（useCompanySettingsStore）が<b>同じ控え</b>を使う。
 * ナビは通信を待たずに最初の描画から社名を出すために読む —— 待ってから入れると
 * 横バー配置で社名の幅ぶん隣が動く（裁定 111・PR #1810 査読）。</p>
 */
export const AUTH_BRANDING_KEY = 'auth_branding_cache';

export function readCachedBranding(): BrandingResponse {
  try {
    const raw = localStorage.getItem(AUTH_BRANDING_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    const { companyName, sloganText, logoImage } = parsed as Record<string, unknown>;
    return {
      companyName: typeof companyName === 'string' ? companyName : undefined,
      sloganText: typeof sloganText === 'string' ? sloganText : undefined,
      logoImage: typeof logoImage === 'string' ? logoImage : undefined,
    };
  } catch {
    return {};
  }
}

export function cacheBranding(branding: BrandingResponse) {
  try {
    localStorage.setItem(AUTH_BRANDING_KEY, JSON.stringify(branding));
  } catch {
    // ロゴ（data URL）が大きくて入らないときは文字だけ控える
    try {
      localStorage.setItem(AUTH_BRANDING_KEY, JSON.stringify({ ...branding, logoImage: undefined }));
    } catch { /* 控えなしでも描ける */ }
  }
}
