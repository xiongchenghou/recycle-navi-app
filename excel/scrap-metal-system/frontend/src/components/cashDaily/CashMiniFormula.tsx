import { useI18n } from '../../i18n/useI18n';
import { signedYen, yen, type CashDailyFigures } from '../../utils/cashDaily';
import { countedShown, diffTileTone, tileTopAmount } from '../../utils/cashDailyTiles';

export const DIFF_TONE_PILL = {
  wait: 'bg-surface-alt text-content-secondary',
  ok: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300',
  bad: 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300',
} as const;

/**
 * 小窓の見出しの下の小さい算式（D 草稿 v5）: ① ＋② −③ ＝あるはず ④ 差額。磁貼と同じ数字（計算条の値・calcFigures）を並べるだけ ——
 * 小窓で ① ② を直すと、閉じなくてもここで差額が動いて見える。狭い幅では折り返す。
 */
export default function CashMiniFormula({ figures, testId }: { figures: CashDailyFigures; testId: string }) {
  const { t } = useI18n();
  const { initTotal, topTotal, spent, expected, countedTotal, difference } = figures;
  const tone = diffTileTone(countedTotal, difference);
  return (
    <div role="group" aria-label={t('cashDaily.mbar.aria')} data-testid={testId}
      className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-content-secondary">
      <span>① <b className="text-[15px] tabular-nums text-content">{yen(initTotal)}</b></span>
      <span>＋ ② <b className="text-[15px] tabular-nums text-content">{tileTopAmount(topTotal)}</b></span>
      <span>− ③ <b className="text-[15px] tabular-nums text-content">{yen(spent)}</b></span>
      <span>＝ {t('cashDaily.mbar.expected')} <b className="text-[15px] tabular-nums text-content">{yen(expected)}</b></span>
      <span>④ <b className="text-[15px] tabular-nums text-content">{countedShown(countedTotal) ? yen(countedTotal) : '—'}</b></span>
      <span className={`rounded-lg px-3 py-0.5 text-base font-extrabold tabular-nums ${DIFF_TONE_PILL[tone]}`} data-tone={tone} data-testid={`${testId}-diff`}>
        {t('cashDaily.bar.diff')} {tone === 'wait' ? '—' : signedYen(difference)}
      </span>
    </div>
  );
}
