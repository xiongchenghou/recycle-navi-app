import { useEffect, useRef, type MutableRefObject } from 'react';
import {
  CARD_DETECT_H, CARD_DETECT_INTERVAL_MS, CARD_DETECT_W, CARD_WATCH_IDLE, cardWatchStep, frameDiffStats, lumaOf,
} from '../utils/counterCardDetect';

type FrameVideo = HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number };

/**
 * P03 開場動画の間、隠れている CZUR の取景を裏で読み、台に証明書が置かれたら 1 回だけ `onPlaced` を呼ぶ（10-26 ⑤）。
 * 見立ては `utils/counterCardDetect.ts`。ここは時計と canvas だけ。
 * 基準（空の台）は `emptyStand` に 1 度だけ置き、同じ頁の間は使い回す（読めなかった回は札が台に載ったまま・大王 10-28）。
 * 渡されなければ `active` が立って最初に読めた 1 枚。
 * 🔴 iOS は動画に覆われた取景の映像を止める（本番 10-27・#1166 で判明）。止まったコマを読み続けると基準と同じ絵しか来ず、
 * 証明書を置いても永久に検知しない（10-28 大王の報告「放了证件也不停」）。そこで毎回 play を促し、
 * requestVideoFrameCallback が使える端末では<b>新しいコマが届いた回だけ</b>読む（止まったコマは数えない）。
 * 🔴 読めない・canvas が使えない・getImageData が投げる（汚染・メモリ）は<b>黙って止める</b> ——
 * そのときは今までどおり「スキップ」「読み取る」で進む。読み取りそのものには触れない。
 */
export function useCardPlacementWatch(
  video: HTMLVideoElement | null, active: boolean, onPlaced: () => void,
  emptyStand?: MutableRefObject<Uint8Array | null>,
) {
  const onPlacedRef = useRef(onPlaced);
  onPlacedRef.current = onPlaced;
  const ownBase = useRef<Uint8Array | null>(null);
  const baseRef = emptyStand ?? ownBase;

  useEffect(() => {
    if (!active || !video) return;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = CARD_DETECT_W;
      canvas.height = CARD_DETECT_H;
      ctx = canvas.getContext('2d', { willReadFrequently: true });
    } catch {
      ctx = null;
    }
    if (!emptyStand) ownBase.current = null;
    let prev: Uint8Array | null = null;
    let state = CARD_WATCH_IDLE;
    // 新しいコマの数え。rVFC の無い端末では null のまま（毎回読む＝今までどおり）
    const fv = video as FrameVideo;
    const canCount = typeof fv.requestVideoFrameCallback === 'function';
    let presented = 0;
    // 0 から始める —— 数えられる端末では最初のコマが届くまで読まない（止まったままの絵を基準にしない）
    let readAt = 0;
    let stopped = false;
    const count = () => {
      if (stopped) return;
      presented += 1;
      try { fv.requestVideoFrameCallback!(count); } catch { /* 数えられなければ毎回読む */ }
    };
    if (canCount) { try { fv.requestVideoFrameCallback!(count); } catch { /* 同上 */ } }
    const nudge = () => {
      try {
        const p = video.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch { /* 促せなくても読むのは続ける */ }
    };
    const timer = window.setInterval(() => {
      if (video.paused) nudge();
      // 流がまだ来ていない（寸法 0）回は数えない
      if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
      // 前に読んだ時から新しいコマが来ていなければ読まない（止まった絵で基準・動き・静止を数えない）
      if (canCount && presented === readAt) { nudge(); return; }
      readAt = presented;
      try {
        ctx!.drawImage(video, 0, 0, CARD_DETECT_W, CARD_DETECT_H);
        const cur = lumaOf(ctx!.getImageData(0, 0, CARD_DETECT_W, CARD_DETECT_H).data);
        if (!baseRef.current) { baseRef.current = cur; prev = cur; return; }
        if (!prev) { prev = cur; return; }
        state = cardWatchStep(state, frameDiffStats(baseRef.current, cur, prev), Date.now());
        prev = cur;
        if (state.placed) {
          window.clearInterval(timer);
          stopped = true;
          onPlacedRef.current();
        }
      } catch {
        // canvas が取れなかった（ctx が null）もここへ来る
        window.clearInterval(timer);
        stopped = true;
      }
    }, CARD_DETECT_INTERVAL_MS);
    return () => { window.clearInterval(timer); stopped = true; };
  }, [video, active, baseRef, emptyStand]);
}
