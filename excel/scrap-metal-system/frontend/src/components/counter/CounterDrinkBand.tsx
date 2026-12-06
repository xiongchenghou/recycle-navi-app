import { useI18n } from '../../i18n/useI18n';
import type { CounterDrinkNotice } from '../../utils/counterDrinkPerk';
import { DRINK_FREEZE_SRC } from '../../utils/counterDrinkBigBox';

/**
 * 確定前の帯と同じ高さ＝「確定する」の釦（{@code --counter-primary-h}）＋上の合図の 1 行 48px
 * （{@code styles/counter-next-action.css} の {@code [data-cue-hint="true"]}）。ここがずれると表と合計が上下に動く
 */
export const COUNTER_DRINK_BAND_HEIGHT = 'calc(var(--counter-primary-h, 72px) + 48px)';

/**
 * 明細頁の「確定する」の後、下の釦の帯を<b>その場で</b>差し替える飲み物のご案内
 * （D 草稿 PT5S3ZeR4ecoE2WtxxG9Fn 方案 A・大王 2026-10-25）。
 *
 * <p>出すかどうか・文（現金＝伝票と代金／それ以外＝伝票）は {@code utils/counterDrinkPerk.ts} が決める。
 * ここは見た目だけ: 左に 1 本を手に取った止め絵（流さない・D 草稿 U8wR34 大王 2026-10-26）、右に一文、右上に小さな緑の「✓ 確認済み」。
 * 動画は正中の大枠（{@code CounterDrinkBigBox}）が 1 回だけ流す。大枠が出ている間は文を隠し、縮んだら淡く出す（{@code quiet}）。</p>
 *
 * <p>🔴 高さは確定前の釦の帯と同じ（{@link COUNTER_DRINK_BAND_HEIGHT}）。帯の上の表・合計は 1px も動かさない（裁定 111）。
 * PC が「出納帳へ記入」するまで出したまま（裁定 66）—— 進度条は置かない。</p>
 */
export function CounterDrinkBand({ notice, quiet = false }: {
  notice: CounterDrinkNotice;
  /** 正中の大枠が出ている間（文を透明に・場所は動かさない） */
  quiet?: boolean;
}) {
  const { t } = useI18n();
  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      data-testid="counter-details-drink"
      data-drink-pay={notice.pay}
      className="relative flex items-center gap-4 overflow-hidden rounded-2xl bg-emerald-50 py-2 pl-2 pr-4"
      style={{ height: COUNTER_DRINK_BAND_HEIGHT }}
    >
      {/* 止め絵だけ（同じ受付で流し直さない＝一人一本の約束を動画でも守る） */}
      <img
        data-testid="counter-details-drink-still"
        className="aspect-[4/3] h-full flex-none rounded-xl bg-white object-cover"
        src={DRINK_FREEZE_SRC}
        alt={t('counterTablet.details.drinkVideo')}
      />
      <p className={`min-w-0 flex-1 pr-20 text-xl font-bold leading-snug text-slate-900 transition-opacity duration-300 ${quiet ? 'opacity-0' : 'opacity-100'}`}
         data-quiet={quiet} data-testid="counter-details-drink-text">
        {t(notice.textKey)}
      </p>
      <span className="absolute right-3 top-2 text-sm font-semibold text-emerald-700" data-testid="counter-details-confirmed">
        ✓ {t('counterTablet.details.confirmed')}
      </span>
    </div>
  );
}
