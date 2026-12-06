/**
 * 手で並べるときの「いまどこへ落ちるか」— 指（ポインタ）の位置と各列・各札の矩形から決める純関数。
 * 版面（矩形）は呼び出し側が測って渡す。jsdom には版面が無いので、判断だけここへ出して試験する。
 */

export interface ColRect { left: number; right: number }
export interface ItemRect { id: number; top: number; bottom: number }
/** 分類のひと続きの境目（`idx` は列の中の位置・`y` はその境目の縦位置） */
export interface BoundaryPoint { idx: number; y: number }

/** 指の x に最も合う列（範囲内なら範囲内の列・外なら中心が近い列） */
export function nearestColumn(x: number, cols: readonly ColRect[]): number {
  if (cols.length === 0) return -1;
  const inside = cols.findIndex((c) => x >= c.left && x <= c.right);
  if (inside >= 0) return inside;
  let best = 0;
  let bd = Infinity;
  cols.forEach((c, i) => {
    const d = Math.abs(x - (c.left + c.right) / 2);
    if (d < bd) { bd = d; best = i; }
  });
  return best;
}

/**
 * 列の中の挿入位置。**掴んでいる物を除いた**並びで、中心が指より下にある最初の札の手前。
 * 掴んでいる物を数えに入れると、同じ列で下へ動かしたとき 1 つずれる。
 */
export function insertIndexAt(y: number, items: readonly ItemRect[], draggedId: number | null): number {
  const rest = items.filter((it) => it.id !== draggedId);
  for (let i = 0; i < rest.length; i++) {
    if (y < (rest[i].top + rest[i].bottom) / 2) return i;
  }
  return rest.length;
}

/** 大分類を落とすとき、指に最も近い境目の位置（境目が無ければ 0） */
export function nearestBoundary(y: number, boundaries: readonly BoundaryPoint[]): number {
  if (boundaries.length === 0) return 0;
  let best = boundaries[0];
  for (const b of boundaries) if (Math.abs(b.y - y) < Math.abs(best.y - y)) best = b;
  return best.idx;
}

/** 看板（列の並び全体）の外か。外で離す＝取り消して元へ飛び戻る */
export function isOutside(x: number, y: number, box: { left: number; right: number; top: number; bottom: number }): boolean {
  return x < box.left || x > box.right || y < box.top || y > box.bottom;
}

/** 品目を掴んで見出しの上へ来たとき、その見出しが「分類変更の落点」になりうるか。
 *  自分の分類の見出し・整块拖（大分類を掴んでいる）・見出しでない所は落点にならない（排版のまま） */
export function isCategoryChangeTarget(a: { dragCat: string | undefined; headerCat: string | null | undefined; isGroup: boolean }): boolean {
  // ★ の箱は分類ではない（主档の分類へ書くと明細の控えへ漏れる）。そこへ落としても分類は変えない
  return !a.isGroup && !!a.headerCat && !!a.dragCat && a.headerCat !== a.dragCat && !a.headerCat.startsWith('★');
}

export type HeaderDrop = 'none' | 'misdrop' | 'pending';

/**
 * 見出しの上で離したときの結果。
 * - `none`   : 落点ではない（通常の排版）
 * - `misdrop`: 0.3 秒止めずに離した＝誤放。何も変えない
 * - `pending`: 0.3 秒止めて離した＝確認条へ（主档はまだ変えない）
 */
export function resolveHeaderDrop(a: { dragCat: string | undefined; headerCat: string | null | undefined; armed: boolean; isGroup: boolean }): HeaderDrop {
  if (!isCategoryChangeTarget(a)) return 'none';
  return a.armed ? 'pending' : 'misdrop';
}

