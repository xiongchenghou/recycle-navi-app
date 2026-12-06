import { useEffect, useRef } from 'react';

/** 長押しで消し続ける間合い（iOS の削除キーに合わせた体感値・大王 2026-10-16 D1） */
export const REPEAT_PRESS_DELAY_MS = 500;
export const REPEAT_PRESS_INTERVAL_MS = 100;

/**
 * 押した瞬間に 1 回、押したままなら 0.5 秒後から 0.1 秒ごとに繰り返す（削除キー用）。
 *
 * <p>指で押したときは pointerdown で 1 回目を打ち、続く click は捨てる（2 字消えないように）。
 * キーボード操作や pointer を伴わない click（試験の fireEvent.click を含む）は click で 1 回打つ。</p>
 *
 * <p>離す・取り消し・指が外れる・無効化・アンマウントで必ず止める（止め忘れると消し続ける）。
 * ⚠️ 触れた指は暗黙に捕捉されるので、キーの外へ滑っても pointerleave は来ない（Pointer Events 仕様）。
 * だから pointermove で座標を見て、キーの外へ出たら止める。</p>
 */
export function useRepeatPress(action: () => void, disabled = false) {
  const latest = useRef(action);
  latest.current = action;
  const timer = useRef<number | null>(null);
  const viaPointer = useRef(false);

  const stop = () => {
    if (timer.current !== null) { window.clearTimeout(timer.current); window.clearInterval(timer.current); timer.current = null; }
  };
  useEffect(() => stop, []);
  useEffect(() => { if (disabled) stop(); }, [disabled]);

  return {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (disabled || e.button > 0) return;
      viaPointer.current = true;
      stop();
      latest.current();
      timer.current = window.setTimeout(() => {
        timer.current = window.setInterval(() => latest.current(), REPEAT_PRESS_INTERVAL_MS);
      }, REPEAT_PRESS_DELAY_MS);
    },
    onPointerUp: stop,
    onPointerCancel: stop,
    onPointerLeave: stop,
    onLostPointerCapture: stop,
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      if (timer.current === null) return;
      const r = e.currentTarget.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) stop();
    },
    onClick: () => {
      if (viaPointer.current) { viaPointer.current = false; return; }
      if (!disabled) latest.current();
    },
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  };
}
