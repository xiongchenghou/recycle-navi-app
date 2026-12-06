import { grabFrame, type CapturedFrame } from './counterIdDocumentCapture';
import { findCardCorners } from './counterIdDocumentCrop';
import { waitForFreshFrame } from './counterLiveFrame';
import { SCAN_MIN_SWEEP_MS } from './counterScanFace';
import { traceScreen } from './counterScreenTrace';

/**
 * 「読み取る」を押した後、光の 1 往復の間は札を探し続ける（2026-11-05・本番の受付統計）。
 *
 * <p>押した瞬間の 1 コマで札が見つからないと、それだけで「置き直し」の頁へ倒れていた。
 * 本番では読み取りの約 6〜7% がこれで、後端の読み取りの失敗（7 件）はごく一部。
 * 置き直しの頁へ行った客は 4 人に 1 人が取消で終わっている。</p>
 *
 * <p>🔴 <b>客の待ちは増えない</b> —— 読めなかった便も光は最低 1 往復（{@code SCAN_MIN_SWEEP_MS}・
 * 大王 10-17）見せてから頁を変えるので、探す窓はその内側に収める。
 * 🔴 <b>自動で撮るのではない</b>（裁定 13x・185）—— 客が押した 1 回の読み取りの中でだけ探す。</p>
 *
 * <p>⚠️ 探している間は 4K を撮らない。{@code findCardCorners} は 480 幅に縮めて見るので軽く、
 * 札が見えた時だけ {@code grabFrame}（1 枚 33MB の canvas）を使う。</p>
 */
export const CAPTURE_RETRY_GAP_MS = 250;
/** 光の終わりまでに置き直しの答えを返すための余り */
const SWEEP_SPARE_MS = 400;
/** 映像が止まっていてもこの時間で次へ進む（読み取りを止めない） */
const NEXT_FRAME_TIMEOUT_MS = 300;

export function captureWindowMs(): number {
  return Math.max(0, SCAN_MIN_SWEEP_MS - SWEEP_SPARE_MS);
}

export async function retryUntilCard<F extends { cropped: boolean }>(opts: {
  grab: () => F | null;
  cardInView: () => boolean;
  nextFrame: () => Promise<void>;
  keepGoing: () => boolean;
  windowMs: number;
  gapMs?: number;
  onRescued?: (elapsedMs: number) => void;
}): Promise<F | null> {
  const first = opts.grab();
  // 🔴 絵が無い便（NO_IMAGE）は探し直さない。札の問題ではなくカメラの問題で、
  //    頁は null を受けてすぐカメラを開き直す（useCounterScanner の recover）。ここで待つと客を待たせる
  if (!first || first.cropped) return first;
  const startedAt = Date.now();
  const gapMs = opts.gapMs ?? CAPTURE_RETRY_GAP_MS;
  while (Date.now() - startedAt < opts.windowMs && opts.keepGoing()) {
    await new Promise((resolve) => setTimeout(resolve, gapMs));
    await opts.nextFrame();
    if (!opts.keepGoing()) break;
    // 🔴 探し直しの失敗で読み取りを落とさない。最初の答えのまま置き直しへ倒れるだけ
    try {
      if (!opts.cardInView()) continue;
      const frame = opts.grab();
      if (frame?.cropped) {
        opts.onRescued?.(Date.now() - startedAt);
        return frame;
      }
    } catch { /* 次のコマで見直す */ }
  }
  return first;
}

/** 受付平板のカメラから札を撮る。映像・canvas に触るのはここだけで、判断は {@link retryUntilCard} */
export function captureCardWithinSweep(
  getVideo: () => HTMLVideoElement | null,
  keepGoing: () => boolean,
): Promise<CapturedFrame | null> {
  return retryUntilCard<CapturedFrame>({
    grab: () => {
      const v = getVideo();
      return v ? grabFrame(v) : null;
    },
    cardInView: () => {
      const v = getVideo();
      return !!v && findCardCorners(v, v.videoWidth, v.videoHeight) !== null;
    },
    nextFrame: () => waitForFreshFrame(getVideo(), NEXT_FRAME_TIMEOUT_MS),
    keepGoing,
    windowMs: captureWindowMs(),
    // ⚠️ 後から本番で効き目を数えるための印。機械の語と数だけ（画面中継の録画に載る）
    onRescued: (elapsedMs) => traceScreen('id-read:rescued', { ms: elapsedMs }),
  });
}
