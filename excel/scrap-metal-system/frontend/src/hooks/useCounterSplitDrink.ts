import { useCallback, useEffect, useState } from 'react';
import { SPLIT_DRINK_CUE_MS, SPLIT_DRINK_IDLE_MS, SPLIT_DRINK_TO_PERK_MS } from '../utils/counterSplitDrink';

/**
 * 拆単の「署名のあとのスロット＋飲み物」の時計だけ（判断は utils/counterSplitDrink.ts）。
 * 頁を畳むのも進むのも呼び手。ここは「何秒経った」を知らせるだけ。
 *
 * @param pageKey 頁の印。null＝頁が無い（時計は全部止まる）
 * @param overlayOpen 特典の盆が重なっている間は「誰も触らない」を数えない（盆が自分の時計を持つ）
 * @param perkAutoDue 摇り終えて特典を開く番か（true になってから 3 秒で {@code onOpenPerk}）
 */
export function useCounterSplitDrinkTimers({ pageKey, overlayOpen, perkAutoDue, onIdleTimeout, onOpenPerk }: {
  pageKey: string | null;
  overlayOpen: boolean;
  perkAutoDue: boolean;
  onIdleTimeout: () => void;
  onOpenPerk: () => void;
}): { cueWaited: boolean; touch: () => void } {
  const [cueWaitedFor, setCueWaitedFor] = useState<string | null>(null);
  const [touches, setTouches] = useState(0);

  useEffect(() => {
    if (pageKey == null) return undefined;
    const timer = window.setTimeout(() => setCueWaitedFor(pageKey), SPLIT_DRINK_CUE_MS);
    return () => window.clearTimeout(timer);
  }, [pageKey]);

  useEffect(() => {
    if (pageKey == null || overlayOpen) return undefined;
    const timer = window.setTimeout(onIdleTimeout, SPLIT_DRINK_IDLE_MS);
    return () => window.clearTimeout(timer);
  }, [pageKey, overlayOpen, touches, onIdleTimeout]);

  useEffect(() => {
    if (pageKey == null || !perkAutoDue) return undefined;
    const timer = window.setTimeout(onOpenPerk, SPLIT_DRINK_TO_PERK_MS);
    return () => window.clearTimeout(timer);
  }, [pageKey, perkAutoDue, onOpenPerk]);

  const touch = useCallback(() => setTouches((n) => n + 1), []);
  return { cueWaited: cueWaitedFor === pageKey && pageKey != null, touch };
}
