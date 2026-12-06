import type { CompanySettings } from '../types';

/**
 * ナビ（左上・上バー）に出す会社名と標語を決める唯一の出どころ。
 *
 * <p>会社設定がまだ届いていない間（settings === null）は<b>何も書かない</b>。
 * ここで仮の社名（「金属スクラップ／株式会社」）を出すと、取得に失敗した・取得を呼び忘れた
 * だけで<b>別の会社の名前が出続ける</b>（2026-11-21 大王指摘。08-17 の掃除で取得の呼び出しごと
 * 消えていて、DB には正しい社名が在るのに 3 か月仮の名前のままだった）。</p>
 *
 * <p>仮の名前を使うのは「届いたが、会社設定に社名がまだ入っていない」ときだけ。</p>
 */
export interface SidebarBrandText {
  name: string;
  slogan: string;
}

export function sidebarBrandText(
  settings: Partial<CompanySettings> | null,
  fallback: SidebarBrandText,
): SidebarBrandText {
  if (!settings) return { name: '', slogan: '' };
  const name = settings.companyName?.trim();
  // 社名が在るのに標語だけ空なら、標語は空のまま（「仁和商事／株式会社」のような継ぎはぎを作らない）
  if (name) return { name, slogan: settings.sloganText?.trim() ?? '' };
  return fallback;
}
