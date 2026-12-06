import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import {
  STAND_VIDEO_POSTER, STAND_VIDEO_RATE, STAND_VIDEO_SRC, STAND_VIDEO_STILL, standVideoCorner, standVideoPulse, standVideoSegment,
  type StandVideoSegment,
} from '../../utils/counterStandGuide';
import { CARD_DETECTED_BADGE_MS, CARD_DETECTED_FADE_MS } from '../../utils/counterCardDetect';
import '../../styles/counter-stand-video.css';

const SEGMENTS: StandVideoSegment[] = [0, 1, 2];
const CAPTION_KEYS = [
  'counterTablet.scan.standVideo.caption0',
  'counterTablet.scan.standVideo.caption1',
  'counterTablet.scan.standVideo.caption2',
] as const;
const CHIP_KEYS = [
  'counterTablet.scan.standVideo.chip0',
  'counterTablet.scan.standVideo.chip1',
  'counterTablet.scan.standVideo.chip2',
] as const;

/** 再生を頼む。拒まれたら（iOS の省電力・自動再生の禁止）false を返す。jsdom のように Promise を返さない実装は通ったとみなす */
function tryPlay(el: HTMLVideoElement | null, onBlocked: () => void) {
  if (!el) return;
  // 1.5 倍（10-28）。play の前に毎回置く —— 端末によっては src の読み込みで 1 倍へ戻る
  el.defaultPlaybackRate = STAND_VIDEO_RATE;
  el.playbackRate = STAND_VIDEO_RATE;
  try {
    const p = el.play() as Promise<void> | undefined;
    if (p && typeof p.catch === 'function') p.catch(() => onBlocked());
  } catch {
    onBlocked();
  }
}

/**
 * P03 の開場動画（D 開場動画 v3・大王 10-26）。取景枠の中に重ねる浮き層 —— 枠の位置・寸法は変えない（裁定 111）。
 * 字幕は動画に焼かず上に重ねる（3 言語）。左上の ①②③ は今の段だけ青。
 * 1.5 倍で 1 遍だけ流し、最後まで見たら `onFinished`（親が外して取景へ戻し「読み取る」を脈打たせ続ける・大王 10-28）。
 * 動画のどこかか右上「スキップ」を押すと止めて、親が外して取景（読み取りの画面）へ戻す（10-26 三つの出口・大王 10-27 実機）。
 * 播放器は #1110 と同じ作法: muted・autoPlay・playsInline（欠けると iOS が全画面の再生器を開き受付ごと乗っ取る）。
 * 自動再生が拒まれたら 1 コマ目＋再生釦（黒い箱にしない）。動きを減らす端末は静止図＋字幕 3 段。
 * 台に証明書が置かれたら（親が `detected`）中央に「✓ 証明書を検知しました」0.5 秒 → 0.25 秒で淡く消え、親が外して取景へ（10-26 ⑤）。
 * 出す／止める・動画か静止図か・右上に何を出すかは `utils/counterStandGuide.ts` で決める。「読み取る」を押せば親が外す＝即止まる。
 */
export function CounterStandVideo({ view, retry, onPulse, onSkip, onFinished, detected = false, onDetectedDone }: {
  view: 'MOTION' | 'STILL';
  /** 読めなかった回の上の帯（`scanRetryKey`）。初回は null。3 回目からは「係員がご案内します…」（裁定 268） */
  retry: 'counterTablet.scan.retry' | 'counterTablet.scan.retryThird' | null;
  /** 「読み取る」を脈打たせるか（③ の段から） */
  onPulse: (on: boolean) => void;
  /** 動画か「スキップ」を押した（出口 ①）—— 親が外して取景へ戻す */
  onSkip: () => void;
  /** 最後まで見た（1 遍だけ・10-28）—— 親が外して取景へ戻す */
  onFinished: () => void;
  /** 台に証明書が置かれた（出口 ③） */
  detected?: boolean;
  /** 検知の札と淡出しが終わった —— 親が外して取景へ戻す */
  onDetectedDone?: () => void;
}) {
  const { t } = useI18n();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [seconds, setSeconds] = useState(0);
  const [blocked, setBlocked] = useState(false);
  const segment = standVideoSegment(seconds);
  const pulse = view === 'STILL' || standVideoPulse({ seconds });
  const corner = standVideoCorner({ view, blocked });
  const playing = view === 'MOTION';
  const [fading, setFading] = useState(false);
  const onDetectedDoneRef = useRef(onDetectedDone);
  onDetectedDoneRef.current = onDetectedDone;
  useEffect(() => {
    if (!detected) return;
    const fade = window.setTimeout(() => setFading(true), CARD_DETECTED_BADGE_MS);
    const done = window.setTimeout(() => onDetectedDoneRef.current?.(), CARD_DETECTED_BADGE_MS + CARD_DETECTED_FADE_MS);
    return () => { window.clearTimeout(fade); window.clearTimeout(done); };
  }, [detected]);

  const onPulseRef = useRef(onPulse);
  onPulseRef.current = onPulse;
  useEffect(() => { onPulseRef.current(pulse); }, [pulse]);
  useEffect(() => () => onPulseRef.current(false), []);

  useEffect(() => {
    if (view === 'MOTION') tryPlay(videoRef.current, () => setBlocked(true));
  }, [view]);

  const restart = () => {
    const el = videoRef.current;
    if (!el) return;
    el.currentTime = 0;
    setSeconds(0);
    setBlocked(false);
    tryPlay(el, () => setBlocked(true));
  };

  const skip = () => {
    videoRef.current?.pause();
    onSkip();
  };

  return (
    <div className={`counter-stand-video pointer-events-none absolute inset-0 z-20 overflow-hidden bg-black ${fading ? 'is-fading' : ''}`}
      data-view={view} data-detected={detected} data-testid="counter-stand-video">
      {view === 'MOTION' && (
        <video
          ref={videoRef}
          src={STAND_VIDEO_SRC}
          poster={STAND_VIDEO_POSTER}
          autoPlay
          muted
          playsInline
          preload="auto"
          controls={false}
          disablePictureInPicture
          aria-label={t('counterTablet.scan.standVideo.label')}
          className="absolute inset-0 h-full w-full object-cover"
          onTimeUpdate={e => setSeconds(e.currentTarget.currentTime)}
          onPlaying={() => setBlocked(false)}
          onEnded={() => onFinished()}
          data-testid="counter-stand-video-player"
        />
      )}
      {view === 'STILL' && (
        <img src={STAND_VIDEO_STILL} alt={t('counterTablet.scan.standVideo.label')}
          className="absolute inset-0 h-full w-full object-cover" data-testid="counter-stand-video-still" />
      )}
      {playing && !blocked && (
        /* 動画のどこを押してもスキップ（客は動画を「押すもの」と思って触る） */
        <button type="button" onClick={skip} aria-label={t('counterTablet.scan.standVideo.skip')}
          className="pointer-events-auto absolute inset-0 cursor-pointer" data-testid="counter-stand-video-tap" />
      )}

      {/* 右は「スキップ ›」の席を常に空ける（帯の行末が釦の下に潜っていた・11-12 実測）。席は出し入れで変えない（裁定 111） */}
      <div className="absolute left-0 right-0 top-0 flex flex-col items-start gap-2 p-3 pr-[9.5rem]"
        data-testid="counter-stand-video-top">
        {retry && (
          <p className="rounded-lg bg-amber-300 px-3 py-1 text-xl font-bold text-neutral-900" data-testid="counter-stand-video-retry">
            {t(retry)}
          </p>
        )}
        {playing && (
          <div className="flex gap-2" aria-hidden>
            {SEGMENTS.map(s => (
              <span key={s} data-on={s === segment}
                className={`counter-stand-video__chip rounded-full px-3 py-1 text-sm font-bold text-white ${s === segment ? 'is-on' : ''}`}>
                {t(CHIP_KEYS[s])}
              </span>
            ))}
          </div>
        )}
      </div>

      {playing && (
        <p className="counter-stand-video__caption absolute bottom-3 left-1/2 max-w-[92%] -translate-x-1/2 whitespace-nowrap rounded-xl px-4 py-1 text-center font-bold text-white"
          data-segment={segment} data-testid="counter-stand-video-caption">
          {t(CAPTION_KEYS[segment])}
        </p>
      )}
      {view === 'STILL' && (
        <ol className="absolute bottom-3 left-3 right-3 flex flex-col gap-1" data-testid="counter-stand-video-steps">
          {SEGMENTS.map(s => (
            <li key={s} className="counter-stand-video__caption rounded-lg px-3 py-0.5 font-bold text-white">
              {t(CHIP_KEYS[s]).slice(0, 1)} {t(CAPTION_KEYS[s])}
            </li>
          ))}
        </ol>
      )}

      {playing && blocked && !detected && (
        <button type="button" onClick={restart} data-testid="counter-stand-video-play"
          className="counter-press pointer-events-auto absolute left-1/2 top-1/2 min-h-[64px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/90 px-8 text-2xl font-bold text-neutral-900 shadow">
          {t('counterTablet.scan.standVideo.play')}
        </button>
      )}
      {/* 右上「スキップ」（浮き層・裁定 111・下は字幕の場所） */}
      {corner === 'SKIP' && (
        <button type="button" onClick={skip} data-corner={corner} data-testid="counter-stand-video-skip"
          className="counter-stand-video__corner counter-press pointer-events-auto absolute right-3 top-3 h-10 rounded-full px-4 text-lg font-bold text-white">
          {t('counterTablet.scan.standVideo.skip')}
        </button>
      )}
      {detected && (
        /* 出口 ③: 中央の札（浮き層・何も押し下げない） */
        <p role="status" className="counter-stand-video__detected absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full px-7 py-3 font-bold text-white"
          data-testid="counter-stand-video-detected">
          {t('counterTablet.scan.standVideo.detected')}
        </p>
      )}
    </div>
  );
}
