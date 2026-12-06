import { create } from 'zustand';
import client from '../api/client';
import type { CompanySettings } from '../types';
import { cacheBranding, readCachedBranding } from '../utils/brandingCache';

/**
 * サイドバーのロゴ・会社名・スローガンの供給元。
 *
 * <p>取得は公開エンドポイント `/auth/branding` — `/company-settings` は JWT 必須で、
 * ページの硬リロード直後は認証状態の復元(localStorage→zustand persist)が非同期のため
 * トークン装着前にリクエストが走って 401 になることがある。かつてはその失敗を
 * `loaded=true` で握りつぶしていたため、一度負けるとサイドバーが既定の
 * 「金属スクラップ/株式会社」に**次のリロードまで釘付け**になっていた
 * (DB には正しい値が入っているのに、という形で発覚)。</p>
 *
 * <p>🔴 <b>初期値はこの端末の控え（ログイン画面と共用・utils/brandingCache.ts）。</b>
 * 通信を待ってから社名を入れると、横バー配置では社名の幅ぶん隣の釦と項目が動く（裁定 111）。
 * 控えは「最初の描画に使う値」であって正ではない —— `loaded` は立てず、必ず取り直す。
 * 届いた値・会社設定画面で保存した値（setState 直書き）は、下の subscribe が同じ控えへ書き戻す。</p>
 */
interface CompanySettingsStore {
  settings: Partial<CompanySettings> | null;
  loaded: boolean;
  fetch: () => Promise<void>;
}

function cachedSettings(): Partial<CompanySettings> | null {
  const c = readCachedBranding();
  const known = c.companyName !== undefined || c.sloganText !== undefined || c.logoImage !== undefined;
  return known ? c : null;
}

export const useCompanySettingsStore = create<CompanySettingsStore>((set, get) => ({
  settings: cachedSettings(),
  loaded: false,
  fetch: async () => {
    if (get().loaded) return;
    try {
      const res = await client.get<Partial<CompanySettings>>('/auth/branding');
      set({ settings: res.data, loaded: true });
    } catch {
      // loaded は立てない — 失敗を「読み込み済み」として固定しない。
      // 次に fetch が呼ばれたとき(別コンポーネントの mount 等)に再試行される
    }
  },
}));

// 控えには公開してよい 3 項目だけを書く（会社設定の全項目を端末へ残さない）
useCompanySettingsStore.subscribe((state, prev) => {
  if (state.settings === prev.settings || !state.settings) return;
  const { companyName, sloganText, logoImage } = state.settings;
  cacheBranding({ companyName: companyName ?? undefined, sloganText: sloganText ?? undefined, logoImage: logoImage ?? undefined });
});
