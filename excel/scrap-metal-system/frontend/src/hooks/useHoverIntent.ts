import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * 「止まったら開く・離れたら少し待って閉じる」（大王 2026-10-26: 0.5 秒未満で通り過ぎただけなら開かない）。
 *
 * - 入って openMs 止まると開く。その前に出たら何も起きない
 * - 開いた後に出ると closeMs 後に閉じる。その間に戻れば閉じない
 * - `openNow()` は待たずに開く（細い列をクリックしたとき）
 * - enabled が false になったら閉じて、仕掛けた時計も止める
 */
export function useHoverIntent({ enabled, openMs, closeMs }: { enabled: boolean; openMs: number; closeMs: number }) {
  const [open, setOpen] = useState(false);
  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimers = useCallback(() => {
    if (openTimer.current) { clearTimeout(openTimer.current); openTimer.current = null; }
    if (closeTimer.current) { clearTimeout(closeTimer.current); closeTimer.current = null; }
  }, []);

  useEffect(() => {
    if (!enabled) { clearTimers(); setOpen(false); }
  }, [enabled, clearTimers]);

  useEffect(() => clearTimers, [clearTimers]);

  const onPointerEnter = useCallback(() => {
    if (!enabled) return;
    if (closeTimer.current) { clearTimeout(closeTimer.current); closeTimer.current = null; }
    if (open || openTimer.current) return;
    openTimer.current = setTimeout(() => { openTimer.current = null; setOpen(true); }, openMs);
  }, [enabled, open, openMs]);

  const onPointerLeave = useCallback(() => {
    if (!enabled) return;
    if (openTimer.current) { clearTimeout(openTimer.current); openTimer.current = null; }
    if (!open || closeTimer.current) return;
    closeTimer.current = setTimeout(() => { closeTimer.current = null; setOpen(false); }, closeMs);
  }, [enabled, open, closeMs]);

  const openNow = useCallback(() => {
    if (!enabled) return;
    clearTimers();
    setOpen(true);
  }, [enabled, clearTimers]);

  const close = useCallback(() => {
    clearTimers();
    setOpen(false);
  }, [clearTimers]);

  return { open: enabled && open, onPointerEnter, onPointerLeave, openNow, close };
}
