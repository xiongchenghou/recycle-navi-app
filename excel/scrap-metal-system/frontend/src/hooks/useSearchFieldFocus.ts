import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * 検索欄（車号・顧客名）の「開いている」状態。
 *
 * <p>blur を即座に閉じないのは、候補をクリックで選ぶ間に閉じてしまわないため。
 * ただの `setTimeout` では**戻ってきたときに前の予約が生き残る**:</p>
 *
 * <pre>
 *   t=0   車号欄から離れる      → 250ms 後に「閉じる」を予約
 *   t=100 車号欄へ戻る          → 開いた状態にする
 *   t=250 予約が発火            → 閉じてしまう ← 入力中なのに閉じる
 * </pre>
 *
 * <p>こうなると以降は**検索が成功して候補が返っても画面には何も出ない**。
 * 本番 2026-09-15 16:37 の実測では、同じ車号 7878（該当顧客 4 件が実在）が
 * 22 秒間に 11 回問い合わされ、応答はすべて 200 だったのに画面は空のままだった。</p>
 *
 * <p>だから focus のたびに予約を必ず取り消す。判断を1か所に閉じ込めてあるのは、
 * 車号欄と顧客名欄で同じ誤りを二度書かないため（以前は各欄に直書きで、
 * 両方とも同じ競合を持っていた）。</p>
 */
export function useSearchFieldFocus(blurDelayMs = 250) {
  const [focused, setFocused] = useState(false);
  const timerRef = useRef<number | null>(null);

  const cancelPendingClose = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  /** 欄に入った（または戻ってきた）。予約済みの「閉じる」は取り消す。 */
  const open = useCallback(() => {
    cancelPendingClose();
    setFocused(true);
  }, [cancelPendingClose]);

  /**
   * 欄から離れた。候補をクリックで選ぶ猶予だけ待ってから閉じる。
   * @param keepOpen 猶予の満了時に true を返すと閉じない（候補の行内編集中など）
   */
  const closeAfterDelay = useCallback((keepOpen?: () => boolean) => {
    cancelPendingClose();
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      if (keepOpen?.()) return;
      setFocused(false);
    }, blurDelayMs);
  }, [blurDelayMs, cancelPendingClose]);

  /** 今すぐ閉じる（予約も取り消す）。ドロップダウン側からの明示的な要求。 */
  const close = useCallback(() => {
    cancelPendingClose();
    setFocused(false);
  }, [cancelPendingClose]);

  useEffect(() => cancelPendingClose, [cancelPendingClose]);

  return { focused, open, closeAfterDelay, close };
}
