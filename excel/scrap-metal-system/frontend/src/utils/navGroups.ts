import type { NavArea } from '../navConfig';

/** 畳める見出しの識別子。⚠️ 表示名ではなく `area` を使う（改名で迷子にならないように） */
const AREAS: readonly NavArea[] = ['daily', 'management', 'settings'];

/**
 * 永続化された「畳んである見出し」を安全な形へ均す。
 *
 * <p>消毒は復元側に置く（`sanitizePageTransition` / `shouldSkipClearConfirm` と同じ型）。
 * `layout-settings` の persist には version も migrate も無いので、
 * 古い値・壊れた値がそのまま流れ込む前提で書く。</p>
 *
 * <p>⚠️ <b>安全側は「全部開いた状態」。</b> 畳むのはナビを隠す方向なので、
 * 壊れた値のせいで<b>メニューが消えて二度と出せない</b>ことが絶対に無いようにする。</p>
 */
export function sanitizeCollapsedAreas(raw: unknown): NavArea[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<NavArea>();
  for (const v of raw) {
    if (typeof v === 'string' && (AREAS as readonly string[]).includes(v)) seen.add(v as NavArea);
  }
  return AREAS.filter(a => seen.has(a));
}

/** 見出しを畳む/開く。戻り値は新しい集合（元の配列は変更しない） */
export function toggleCollapsedArea(current: readonly NavArea[], area: NavArea): NavArea[] {
  return current.includes(area)
    ? current.filter(a => a !== area)
    : AREAS.filter(a => a === area || current.includes(a));
}

/**
 * 畳んだ見出しの中に「今いる画面」があるか。
 *
 * <p>畳んだ先に現在地があるとき<b>入口のほうを光らせる</b>ための判定。
 * これが無いと、畳んだ瞬間に「今どこに居るか」を示すものが画面から消える
 * ＝折り畳み UI の最低条件。</p>
 *
 * <p>同じ判定を PC 横バーの「その他」・手機の「メニュー」・縦の見出しで共有する。
 * コピーすると片方だけ直る事故になる。</p>
 */
export function holdsCurrentPath(items: readonly { to: string }[], pathname: string): boolean {
  return items.some(i => pathname === i.to || pathname.startsWith(i.to + '/'));
}
