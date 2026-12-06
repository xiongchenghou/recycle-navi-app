import { useEffect } from 'react';

/**
 * 署名・手書きの間は画面の録画を<b>丸ごと止める</b>（大王 2026-10-16「签名绝对不能卡…任何时候都不能卡」）。
 *
 * <p>canvas を録らないだけでは足りない —— rrweb は止めない限り pointermove ごとに自分の
 * 受け手を走らせる。客が書いている間は録画の仕事を主線程に 1 つも置かない、が約束。</p>
 *
 * <p>止める側（署名欄・手書き欄）は {@link useScreenRecordingPause} を呼ぶだけ。何枚重なっても数で持つ
 * ので、片方が先に外れても録画は戻らない。録画の側は {@link onScreenPauseChange} で聞く。</p>
 */
let holders = 0;
const listeners = new Set<(paused: boolean) => void>();

export function isScreenRecordingPaused(): boolean {
  return holders > 0;
}

export function onScreenPauseChange(fn: (paused: boolean) => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

function notify(): void {
  const paused = holders > 0;
  for (const fn of listeners) {
    try { fn(paused); } catch { /* 中継は業務を止めない */ }
  }
}

/** 戻り値を呼ぶと手放す（2 回呼んでも 1 回分しか減らない） */
export function acquireScreenPause(): () => void {
  holders += 1;
  if (holders === 1) notify();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holders = Math.max(0, holders - 1);
    if (holders === 0) notify();
  };
}

/** この部品が画面に在る間、録画を止める */
export function useScreenRecordingPause(): void {
  useEffect(() => acquireScreenPause(), []);
}
