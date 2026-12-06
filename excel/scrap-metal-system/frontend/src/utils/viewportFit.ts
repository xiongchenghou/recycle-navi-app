/**
 * ポップアップを画面の中に収める計算。
 *
 * 2026-08-16、手機で「画面外に出て届かない UI」が 3 件見つかった。うち 2 件は
 * `position: fixed` だったため**スクロールバーすら出ず**、指で引きずって探すこともできなかった。
 *
 * 同じ算法が既に 4 か所で手書きされていて（`MiniRegionPicker` / `ClassNumPad` /
 * `KanaPicker` / `expense/AccountSelect`）、**`PlateCard` だけ 2 行欠けていた**のが原因。
 * 手書きを増やさないよう、ここへ 1 本に寄せる。
 */

/** 画面の縁からこれだけは空ける。既存 4 か所の実装と同じ値。 */
export const VIEWPORT_MARGIN = 8;

export interface ClampPopupInput {
  /** 押されたボタンの左端（`getBoundingClientRect().left`） */
  triggerLeft: number;
  /** ポップアップの希望幅 */
  popupW: number;
  /** `window.innerWidth` */
  viewportW: number;
  /** 縁の余白。既定 8 */
  margin?: number;
}

export interface ClampPopupResult {
  /** 実際に置く left */
  left: number;
  /** 実際に出せる幅（画面より広い希望幅はここで縮む） */
  width: number;
}

/**
 * ポップアップの left と幅を画面内へ収める。
 *
 * 右へ溢れるなら左へ寄せ、**それでも左が負になるなら margin で止める**。
 * 左で止めた結果まだ右が出るときは、幅そのものを詰める
 * （＝画面より広いポップアップは、画面幅に合わせて縮める）。
 *
 * ⚠️ 右クランプだけ書いて左クランプを忘れると、`viewportW < popupW` のときに
 * **left が負**になる。`PlateCard` が実際にそれで、375px 幅で left = −73 だった。
 */
export function clampPopup({
  triggerLeft,
  popupW,
  viewportW,
  margin = VIEWPORT_MARGIN,
}: ClampPopupInput): ClampPopupResult {
  // 画面より広い希望幅は、まず画面に合わせて縮める
  const width = Math.max(0, Math.min(popupW, viewportW - margin * 2));

  let left = triggerLeft;
  // 右へ溢れるなら左へ寄せる
  if (left + width > viewportW - margin) left = viewportW - width - margin;
  // 寄せすぎて左から出たら止める（← これが 4 か所にあって PlateCard に無かった行）
  if (left < margin) left = margin;

  return { left, width };
}

/** localStorage から復元した寸法。何が入っているか分からない前提で扱う。 */
export interface StoredSize {
  w: number;
  h: number;
}

/**
 * 永続化された寸法を、今の画面で使える値に直す。**復元側で必ず通すこと。**
 *
 * 「保存時にサニタイズすれば良い」は誤り — **既に汚れている端末は、アプリを更新しても
 * 治らない**（ユーザーにキャッシュ削除を頼む羽目になる）。だから復元側が本体。
 *
 * 数値でない値（`'abc'` → `NaN`）は既定値へ倒す。`NaN` は比較を全部素通りするので、
 * `Math.max`/`Math.min` のクランプだけでは止まらない。
 */
export function sanitizeStoredSize(
  raw: unknown,
  viewportW: number,
  fallback: StoredSize,
  margin = VIEWPORT_MARGIN
): StoredSize {
  const maxW = Math.max(0, viewportW - margin * 2);

  const pick = (v: unknown, def: number): number => {
    const n = typeof v === 'number' ? v : Number(v);
    return Number.isFinite(n) && n > 0 ? n : def;
  };

  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    w: Math.min(pick(src.w, fallback.w), maxW),
    h: pick(src.h, fallback.h),
  };
}
