import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { useI18n } from '../../i18n/useI18n';
import type { CounterDrinkPay } from '../../utils/counterDrinkPerk';
import {
  DRINK_BIG_BOX_MS, DRINK_BIG_BOX_SHRINK_MS, DRINK_BIG_POSTER_SRC, DRINK_BIG_VIDEO_SRC,
} from '../../utils/counterDrinkBigBox';

/** 縮む先＝下の帯の左の止め絵（{@code CounterDrinkBand}） */
const BAND_STILL_SELECTOR = '[data-testid="counter-details-drink-still"]';

/** 再生を頼む。拒まれても 1 コマ目（poster）が残るので何もしない */
function tryPlay(el: HTMLVideoElement | null) {
  if (!el) return;
  try {
    const p = el.play() as Promise<void> | undefined;
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch {
    /* 1 コマ目のまま */
  }
}

/**
 * 「確定する」の直後に画面の正中へ浮かぶ飲み物の大枠（D 草稿 U8wR34VKshqgwM7biU4EWP・大王 2026-10-26）。
 *
 * <p>776×640 の白い枠に 640×480 の動画と 2 行の大字（声と同じ言葉）。後ろの明細は暗くするだけで
 * 位置も大きさも動かさない（裁定 111・浮き層）。約 8 秒（{@link DRINK_BIG_BOX_MS}）か、客が枠のどこかを
 * 押したら（大王 A）、0.5 秒で下の帯の止め絵の位置へ縮んで消える。声は止めない（声は頁の声が持つ）。</p>
 *
 * <p>動画は #1110 と同じ作法: muted・autoPlay・playsInline。拒まれたら 1 コマ目のまま。ループしない＝1 本を手に取って止まる。
 * 出すかどうかは {@code utils/counterDrinkBigBox.ts}（5,000 円以上・特典の下限〔既定 10 万円〕未満・同じ受付で 1 回）。</p>
 */
export function CounterDrinkBigBox({ pay, onClosed }: { pay: CounterDrinkPay; onClosed: () => void }) {
  const { t, locale } = useI18n();
  const boxRef = useRef<HTMLButtonElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [shrink, setShrink] = useState<CSSProperties | null>(null);
  const [shown, setShown] = useState(false);
  const onClosedRef = useRef(onClosed);
  onClosedRef.current = onClosed;

  useLayoutEffect(() => { tryPlay(videoRef.current); }, []);
  // 入る時は不透明へ（1 フレーム後に切り替えて opacity の遷移を掛ける）
  useEffect(() => {
    const id = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(id);
  }, []);

  const startShrink = () => {
    if (shrink) return;
    videoRef.current?.pause();
    setShrink(shrinkTransform(boxRef.current));
  };
  const startShrinkRef = useRef(startShrink);
  startShrinkRef.current = startShrink;

  useEffect(() => {
    const id = window.setTimeout(() => startShrinkRef.current(), DRINK_BIG_BOX_MS);
    return () => window.clearTimeout(id);
  }, []);
  useEffect(() => {
    if (!shrink) return;
    const id = window.setTimeout(() => onClosedRef.current(), DRINK_BIG_BOX_SHRINK_MS);
    return () => window.clearTimeout(id);
  }, [shrink]);

  return (
    <div className="counter-drink-big pointer-events-none fixed inset-0 z-[60] flex items-center justify-center"
      data-testid="counter-drink-big" data-phase={shrink ? 'shrinking' : 'open'}>
      <div aria-hidden
        className="pointer-events-auto absolute inset-0 bg-slate-900/40 transition-opacity"
        style={{ opacity: shown && !shrink ? 1 : 0, transitionDuration: `${shrink ? DRINK_BIG_BOX_SHRINK_MS : 250}ms` }}
        data-testid="counter-drink-big-dim" />
      {/* 枠のどこを押しても縮む（大王 A）。暗い層は後ろの明細を押させないだけ（約 8 秒で必ず縮む） */}
      <button ref={boxRef} type="button" onClick={startShrink}
        aria-label={t('counterTablet.details.drinkBigClose')}
        className="pointer-events-auto relative flex h-[640px] max-h-[calc(100dvh-32px)] w-[776px] max-w-[calc(100vw-32px)] origin-top-left cursor-pointer flex-col items-center overflow-hidden rounded-[28px] bg-white px-7 pb-[26px] pt-6 text-center shadow-2xl"
        style={{
          opacity: shown || shrink ? 1 : 0,
          transform: shrink?.transform,
          transition: `opacity 250ms, transform ${DRINK_BIG_BOX_SHRINK_MS}ms cubic-bezier(.3,.7,.2,1)`,
        }}
        data-testid="counter-drink-big-box">
        <video ref={videoRef}
          src={DRINK_BIG_VIDEO_SRC}
          poster={DRINK_BIG_POSTER_SRC}
          autoPlay
          muted
          playsInline
          preload="auto"
          controls={false}
          disablePictureInPicture
          aria-label={t('counterTablet.details.drinkVideo')}
          className="pointer-events-none h-[480px] w-[640px] max-w-full flex-none rounded-[18px] bg-slate-200 object-cover"
          data-testid="counter-drink-big-video" />
        {/* 英語は 38px だと 871px で折り返し、下の 1 行が枠の外へ切れる（枠の内側は 720px）→ 1 行に収まる 31px */}
        <span className="mt-[18px] block font-black leading-tight text-slate-900" style={{ fontSize: locale === 'en-US' ? 31 : 38 }}
          data-testid="counter-drink-big-line1">
          {t('counterTablet.details.drinkBigLine1')}
        </span>
        <span className="mt-2 block text-2xl font-bold text-slate-700" data-testid="counter-drink-big-line2">
          {t(pay === 'CASH' ? 'counterTablet.details.drinkBigCash' : 'counterTablet.details.drinkBigSlip')}
        </span>
        <span className="absolute right-5 top-3.5 rounded-full bg-emerald-50 px-3 py-0.5 text-[15px] font-bold text-emerald-700">
          ✓ {t('counterTablet.details.confirmed')}
        </span>
      </button>
    </div>
  );
}

/** 大枠を下の帯の止め絵へ重ねる変形（動画の幅を止め絵の幅に合わせる）。帯が見つからなければ真ん中で小さくするだけ */
function shrinkTransform(box: HTMLElement | null): CSSProperties {
  const target = typeof document === 'undefined' ? null : document.querySelector(BAND_STILL_SELECTOR);
  const video = box?.querySelector('video');
  if (!box || !target || !video) return { transform: 'scale(0.3)' };
  const b = box.getBoundingClientRect();
  const v = video.getBoundingClientRect();
  const r = target.getBoundingClientRect();
  if (!v.width || !r.width) return { transform: 'scale(0.3)' };
  const s = r.width / v.width;
  // 変形の原点は枠の左上。枠の中の動画の左上を止め絵の左上へ
  const dx = r.left - (b.left + (v.left - b.left) * s);
  const dy = r.top - (b.top + (v.top - b.top) * s);
  return { transform: `translate(${dx}px, ${dy}px) scale(${s})` };
}
