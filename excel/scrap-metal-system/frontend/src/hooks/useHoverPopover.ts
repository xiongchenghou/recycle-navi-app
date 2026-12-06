import { useCallback, useEffect, useRef, useState } from 'react';
import type { FocusEvent } from 'react';

/** 離れてから閉じるまでの猶予。面から札へ動く途中の数 px（隙間）や、斜めに動かしたときのぶれで閉じない */
export const CLOSE_DELAY_MS = 180;

/**
 * 「乗せると開く」小さな札（hover popover）の共通の挙動。
 *
 * <p>🔴 旧 {@code DailyLedgerChip} は ①onMouseEnter で開いたあと onClick が<b>切替</b>で、乗せて押すと閉じた
 * ②面と札の間に 4px の空白があり、onMouseLeave で即閉じたので札へ着く前に消えた（大王 2026-10-06）。
 * この形を<b>書けなくする</b>ためにここへ寄せた: クリックは「開く＋固定」で閉じない・離れても猶予があり・
 * 固定は Esc／外側の押下／面のもう一度の押下で閉じる。</p>
 *
 * <p>使い方: 外枠に {@code rootProps}（ref と出入り・焦点）、面の button に {@code faceProps}。
 * 札は外枠の子として描く（外枠の hover 判定に入る）。札の見た目の間隔は空白ではなく
 * {@code ::before} の透明な橋で作る（{@code order-tabs.css} の {@code .daily-ledger-chip__pop::before}）。</p>
 */
export function useHoverPopover(closeDelayMs: number = CLOSE_DELAY_MS) {
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const open = hovered || pinned;

  const cancelClose = useCallback(() => {
    if (timer.current != null) { clearTimeout(timer.current); timer.current = null; }
  }, []);
  const close = useCallback(() => {
    cancelClose();
    setHovered(false);
    setPinned(false);
  }, [cancelClose]);
  const enter = useCallback(() => { cancelClose(); setHovered(true); }, [cancelClose]);
  const leave = useCallback(() => {
    cancelClose();
    timer.current = setTimeout(() => { timer.current = null; setHovered(false); }, closeDelayMs);
  }, [cancelClose, closeDelayMs]);

  useEffect(() => cancelClose, [cancelClose]);

  // 開いている間だけ、Esc と外側の押下を見る
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    const onDown = (e: Event) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node | null)) close();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
    };
  }, [open, close]);

  return {
    open,
    pinned,
    close,
    rootProps: {
      ref: rootRef,
      onMouseEnter: enter,
      onMouseLeave: leave,
      onFocus: enter,
      onBlur: (e: FocusEvent<HTMLElement>) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) leave();
      },
    },
    faceProps: {
      'aria-expanded': open,
      // 開くだけ。固定されていたらもう一度の押下で閉じる（指でも閉じられる）
      onClick: () => { if (pinned) close(); else { cancelClose(); setPinned(true); } },
    },
  };
}
