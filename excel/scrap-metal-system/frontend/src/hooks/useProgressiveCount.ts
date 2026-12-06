import { useEffect, useState } from 'react';

/**
 * 長い表を<b>頭から少しずつ</b>描くための件数（出納帳の月表示・2026-10-30 大王「只画看得见的行」）。
 *
 * <p>最初の描画は {@code first} 行だけ（画面に入るのはせいぜい 30 行）。残りは 1 フレームずつ
 * {@code step} 行足していき、最後は全行が DOM に揃う —— ブラウザの「ページ内検索」（Ctrl+F）で
 * 月の全行が引けることは変えない（見えない行を描かない窓方式にするとそこが壊れる）。
 * 足すのは表の<b>下</b>だけなので、いま見えている行は 1px も動かない（裁定 111）。</p>
 *
 * <p>{@code resetKey} が変わったら（期間を替えた・取り直した）頭からやり直す。</p>
 */
export function useProgressiveCount(total: number, resetKey: unknown, first = 120, step = 300): number {
  const [count, setCount] = useState(() => Math.min(total, first));
  const [prevKey, setPrevKey] = useState(resetKey);
  // 描画中に key の変化を拾う（effect で戻すと、一度だけ全行を描いてしまう）
  if (prevKey !== resetKey) {
    setPrevKey(resetKey);
    setCount(Math.min(total, first));
  }
  useEffect(() => {
    if (count >= total) return;
    const id = window.setTimeout(() => setCount((c) => Math.min(total, c + step)), 16);
    return () => window.clearTimeout(id);
  }, [count, total, step]);
  return Math.min(count, total);
}
