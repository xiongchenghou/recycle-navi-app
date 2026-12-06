import { Children, type ReactNode } from 'react';
import { twMerge } from 'tailwind-merge';

/**
 * 🔴 最高指示 111 の予約枠（大王 2026-10-23「出た／消えたで他が動かない」）。
 *
 * 後から出る提示（送信の失敗・照合の結果・確認中…）を流れの中へ差し込むと下の釦や表が押し下がるので、
 * 出る場所を先に空けておく。中身が有っても無くても<b>少なくとも</b> `heightClass` の高さを取る。
 * - ふだんの文（1〜2 行）は枠に収まるので、出ても消えても外寸は変わらない
 * - 枠より長い文（後端の長い説明・「結果不明」など）は<b>枠を押し広げて全部見せる</b>。
 *   切り捨てたり枠の中でスクロールさせたりしない —— 再試行・出口の釦が隠れると営業が止まる
 *   （2026-10-23 審査: 固定高では長い失敗文と釦が枠外へ押し出された）。稀に伸びるのは隠すよりまし
 * - 実装は格子の 1 区画に「高さだけの空き」と中身を重ねる（高さ＝大きい方）。`min-h-*` の
 *   動的組み立ては Tailwind が拾えないので使わない
 * - 空のときは `aria-hidden`（読み上げに空の枠を出さない）
 *
 * 使い方: `{err && <div role="alert" …>}` を `<ReservedSlot heightClass="h-12">{err && <div role="alert" data-no-jump="reserved" …>}</ReservedSlot>`
 * 外側の配置（余白・格子位置）は `className`、中身の並べ方（flex・gap）は `innerClassName`。
 */
export default function ReservedSlot({ heightClass, className, innerClassName, children, testId }: {
  heightClass: string;
  className?: string;
  innerClassName?: string;
  children?: ReactNode;
  testId?: string;
}) {
  const empty = Children.toArray(children).length === 0;
  return (
    <div className={twMerge('grid shrink-0', className)} aria-hidden={empty || undefined}
      data-reserved-slot="" data-testid={testId}>
      <div aria-hidden className={twMerge('col-start-1 row-start-1', heightClass)} data-reserved-slot-space="" />
      <div className={twMerge('col-start-1 row-start-1 min-w-0', innerClassName)}>{children}</div>
    </div>
  );
}
