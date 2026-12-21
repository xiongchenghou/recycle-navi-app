import { useEffect, useMemo, useRef, useState } from 'react';
import { trackCounterUx } from '../../hooks/useCounterUx';
import { useI18n } from '../../i18n/useI18n';
import { REVIEW_SHOWN_AFTER_MS, reviewQrPath } from '../../utils/counterReviewAsk';

/**
 * Google マップの口コミのお願い（裁定 280〔仮番〕・草稿 H9zWrynvYZeQCMwisN5GC6）。
 *
 * <p>🔴 「5 つ星で」とは書かない。星は絵だけ・評価はご自由です（Google の方針）。贈り物・特典とはつながない。
 * 客は自分のスマホで読む（iPad は外へ開かない）。</p>
 */

/** QR（白地 4 モジュールの余白つき・黒） */
export function ReviewQr({ url, px, testId }: { url: string; px: number; testId?: string }) {
  const { size, d } = useMemo(() => reviewQrPath(url), [url]);
  const quiet = 4;
  return (
    <svg viewBox={`${-quiet} ${-quiet} ${size + quiet * 2} ${size + quiet * 2}`} width={px} height={px}
      shapeRendering="crispEdges" role="img" aria-label="QR" data-testid={testId} className="shrink-0 rounded-lg bg-white">
      <rect x={-quiet} y={-quiet} width={size + quiet * 2} height={size + quiet * 2} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}

/** 星 5 つの絵（数は書かない） */
function Stars({ px }: { px: number }) {
  return (
    <span className="inline-flex gap-1" aria-hidden data-testid="counter-review-stars">
      {[0, 1, 2, 3, 4].map(i => (
        <svg key={i} viewBox="0 0 24 24" width={px} height={px}>
          <path d="M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.3 1.3-6.6-4.9-4.6 6.6-.8z" fill="#f5b301" />
        </svg>
      ))}
    </span>
  );
}

/**
 * 明細の表の席に差し替える大きい画面。席の寸法は表の箱と同じ（親が h-full で渡す）—— 下の帯・合計は 1px も動かない（裁定 111）。
 */
export function CounterReviewAskCard({ url, narrow, onShown, side = false }: { url: string; narrow: boolean; onShown?: () => void;
  /** 「お受け取り」画面の右の席（細長い・縦に積む）。文は同じ（「右の四角い模様」だけは位置が合わないので出さない） */
  side?: boolean }) {
  const { t } = useI18n();
  const qrPx = narrow ? 200 : 240;
  // 「見た」は画面に載っている間だけ数える（親の条件では出ていても、拆単の次の人の面などで描かれない便がある）。
  // 載ってから REVIEW_SHOWN_AFTER_MS 居続けたら 1 回。外れたら数えない
  const onShownRef = useRef(onShown);
  onShownRef.current = onShown;
  useEffect(() => {
    const id = window.setTimeout(() => onShownRef.current?.(), REVIEW_SHOWN_AFTER_MS);
    return () => window.clearTimeout(id);
  }, []);
  if (side) {
    return (
      <div className="counter-face-in flex w-full flex-col items-center gap-2.5 rounded-[20px] border border-[#d2d2d7] bg-white px-5 py-4 text-center"
        data-testid="counter-review-card" data-side="yes" role="region" aria-label={t('counterTablet.review.title')}>
        <Stars px={28} />
        {/* 折り目は読点の所（狭い席で「マ／ップ」と語の途中で切らない）。後読みの正規表現は旧い iPad で頁ごと落ちるので使わない */}
        <p className="text-[19px] font-bold leading-snug text-slate-900" data-testid="counter-review-title">
          {t('counterTablet.review.title').match(/[^、，,]+[、，,]?/g)?.map((part, i) => <span key={i} className="inline-block">{part.trim()}&nbsp;</span>)}
        </p>
        <ReviewQr url={url} px={190} testId="counter-review-qr" />
        <p className="text-[16px] leading-snug text-slate-700" data-testid="counter-review-how">{t('counterTablet.review.howToHere')}</p>
        <p className="text-[17px] font-semibold leading-snug text-[#0071e3]" data-testid="counter-review-stars-only">{t('counterTablet.review.starsOnly')}</p>
        <p className="text-[16px] leading-snug text-slate-500">{t('counterTablet.review.free')}</p>
      </div>
    );
  }
  return (
    <div className="counter-face-in flex h-full min-h-0 items-center gap-6 overflow-hidden rounded-xl border border-slate-200 bg-white px-6"
      data-testid="counter-review-card" role="region" aria-label={t('counterTablet.review.title')}>
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <Stars px={narrow ? 30 : 36} />
        <p className="font-bold leading-snug text-slate-900" style={{ fontSize: narrow ? 24 : 30 }} data-testid="counter-review-title">
          {t('counterTablet.review.title')}
        </p>
        <p className="leading-snug text-slate-700" style={{ fontSize: 20 }}>{t('counterTablet.review.howTo')}</p>
        <p className="font-semibold leading-snug text-[#0071e3]" style={{ fontSize: 20 }} data-testid="counter-review-stars-only">
          {t('counterTablet.review.starsOnly')}
        </p>
        <p className="leading-snug text-slate-500" style={{ fontSize: 20 }}>{t('counterTablet.review.free')}</p>
      </div>
      <ReviewQr url={url} px={qrPx} testId="counter-review-qr" />
    </div>
  );
}

/**
 * 完了の画面の角の小さい QR（浮き層・他を動かさない）。押すと大きくなり、「とじる」で戻る（完了の画面の時間切れでも消える）。
 * `openAtStart`: 明細の席で大きい画面を見た客は、完了の画面に入った時から大きい QR を開いておく（大王 11-19「再留 20 秒」）。
 * その客の角は「出した」に数えない（日ごとの「小さい QR を出した数」は、大きい画面を見ていない客の数のまま）。
 */
export function CounterReviewCorner({ url, onOpenChange, openAtStart = false }: { url: string; onOpenChange?: (open: boolean) => void; openAtStart?: boolean }) {
  const { t } = useI18n();
  const [big, setBigState] = useState(openAtStart);
  const setBig = (open: boolean) => { setBigState(open); onOpenChange?.(open); };
  // 消えるとき（完了画面の時間切れ・次の客）は親の「開いている」を必ず戻す —— 残ると次の完了画面の 8 秒が止まる
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;
  const openAtStartRef = useRef(openAtStart);
  useEffect(() => {
    if (openAtStartRef.current) onOpenChangeRef.current?.(true);
    else trackCounterUx('TAP', 'review-small-shown');
  }, []);
  useEffect(() => () => onOpenChangeRef.current?.(false), []);
  return (
    <>
      <button type="button" onClick={() => setBig(true)} data-testid="counter-review-small"
        className="fixed bottom-4 right-4 z-20 flex items-center gap-3 rounded-2xl border border-slate-200 bg-white/95 p-2 pr-4 text-left shadow-md">
        <ReviewQr url={url} px={96} />
        <span className="flex flex-col gap-1">
          <Stars px={20} />
          <span className="font-semibold leading-tight text-slate-700" style={{ fontSize: 20 }}>{t('counterTablet.review.small')}</span>
        </span>
      </button>
      {big && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/40 p-6" data-testid="counter-review-big">
          <div className="flex max-w-3xl flex-col items-center gap-4 rounded-[20px] bg-white p-8 text-center">
            <Stars px={36} />
            <p className="font-bold leading-snug text-slate-900" style={{ fontSize: 30 }}>{t('counterTablet.review.title')}</p>
            <ReviewQr url={url} px={280} testId="counter-review-big-qr" />
            <p className="font-semibold text-[#0071e3]" style={{ fontSize: 20 }}>{t('counterTablet.review.starsOnly')}</p>
            <button type="button" onClick={() => setBig(false)} data-testid="counter-review-big-close"
              className="min-h-[56px] rounded-full bg-slate-200 px-8 font-bold text-slate-800" style={{ fontSize: 24 }}>
              {t('counterTablet.review.close')}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
