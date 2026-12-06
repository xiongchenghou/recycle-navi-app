/**
 * 取景の映像から撮る前に、新しい 1 コマが届くのを待つ（本番 10-27・首扫失败）。
 *
 * 開場動画の間に取景の映像が止まっていた（iOS は見えない自動再生の映像を止める）と、
 * 「読み取る」はそのまま<b>台に何も無い古いコマ</b>を撮ってしまう。動画から読み取りへ来た便だけ、
 * 再生を促して次のコマ（requestVideoFrameCallback）を待つ。
 * 🔴 待ちは上限つき —— コマが来ない端末・rVFC の無い端末でも時間で撮る（読み取りを止めない）。
 */
export const FRESH_FRAME_TIMEOUT_MS = 600;

type FrameVideo = HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number };

export function waitForFreshFrame(video: HTMLVideoElement | null, timeoutMs = FRESH_FRAME_TIMEOUT_MS): Promise<void> {
  return new Promise(resolve => {
    if (!video) { resolve(); return; }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(finish, timeoutMs);
    try {
      const p = video.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch { /* 再生を促せなくても撮るのは止めない */ }
    const v = video as FrameVideo;
    if (typeof v.requestVideoFrameCallback === 'function') {
      try { v.requestVideoFrameCallback(() => finish()); } catch { /* 時間で撮る */ }
    }
  });
}
