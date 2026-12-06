import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/types';
import type { PostCloseItem } from '../../types/cashDaily';
import { yen } from '../../utils/cashDaily';
import { clockTime } from '../../utils/cashDailyPage';

const signedYen = (n: number) => `${n < 0 ? '−' : ''}${yen(Math.abs(n))}`;

/**
 * 決算した後に ①②・出納帳が直された日だけ出す橙の箱（v3）。差額は自動で計算し直してあり、決算したときの差額と並べて見せる。
 * 出すかどうかはサーバの postCloseChanges（決算の時刻より後の監査行）だけで決める —— 再読込では出ない。
 */
export default function CashPostCloseBox({ settledDifference, nowDifference, items }: {
  settledDifference: number; nowDifference: number; items: readonly PostCloseItem[];
}) {
  const { t } = useI18n();
  return (
    <div role="status" data-testid="cash-post-close" className="flex flex-col gap-1.5 rounded-lg border border-amber-400 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
      <b>{t('cashDaily.postClose.title')}</b>
      <span data-testid="cash-post-close-diff">{t('cashDaily.postClose.diff', { before: signedYen(settledDifference), after: signedYen(nowDifference) })}</span>
      <span className="text-xs">{t('cashDaily.postClose.reenterHint')}</span>
      {items.length > 0 && (
        <ul className="flex flex-col gap-0.5 border-t border-amber-300 pt-1 text-xs" data-testid="cash-post-close-items">
          {items.map((it, i) => (
            <li key={i}>
              {clockTime(it.at)} {it.by ?? ''} {t(`cashDaily.postClose.kind.${it.kind}` as TranslationKey)}
              {it.amount !== null ? ` ${signedYen(it.amount)}` : ''}
              {it.reason ? ` ${t('cashDaily.b2.reasonShown', { reason: it.reason })}` : ''}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
