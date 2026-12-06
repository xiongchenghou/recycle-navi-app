import { useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/types';
import type { ReplenishToday } from '../../types/cashDaily';
import { DENOM_KEYS, yen } from '../../utils/cashDaily';
import { hasNegative, topGridRows } from '../../utils/replenishRecord';

interface Props {
  /** その日の ② の応答（未読込は null） */
  today: ReplenishToday | null;
}

const signedYen = (n: number) => `${n < 0 ? '−' : ''}${yen(Math.abs(n))}`;

/**
 * ② 途中の出し入れの格子（見るだけ・D 草稿 v3 7rpDLKDs4NRUNbk6opT3kK）。今日ここまでの枚数＝入れた − 取り出した。
 * マイナスの面額は赤で知らせるだけ（記録は止めない）。数を動かすのは下の「記録を追加」と記録の行だけ。
 */
export default function ReplenishGrid({ today }: Props) {
  const { t } = useI18n();
  const all = topGridRows(today);
  // D 草稿 v2: 動いた面額だけ出す（10 種を並べるとカードが伸びる）。全部見たいときは切り替える
  const [showAll, setShowAll] = useState(false);
  const moved = all.filter(r => r.in > 0 || r.out > 0);
  const rows = showAll ? all : moved;
  return (
    <div className="m-2 flex flex-col gap-1.5" data-testid="cash-top-grid">
      <p className="rounded-md bg-surface-alt px-2 py-1 text-xs text-content-secondary">
        <span className="mr-1 rounded bg-surface-card px-1.5 text-[11px] font-bold text-content-secondary">{t('cashDaily.b2.viewOnly')}</span>
        {t('cashDaily.b2.gridHintV3')}
      </p>
      <table className="w-full text-[13px] tabular-nums">
        <tbody>
          {rows.map(r => (
            <tr key={r.denom} className="border-b border-line last:border-b-0" data-testid={`cash-top-row-${DENOM_KEYS[r.index]}`}>
              <td className="py-1 pl-2 text-content-secondary">{t(`cashDaily.denomName.${r.denom}` as TranslationKey)}</td>
              <td data-testid={`cash-top-count-${r.denom}`} data-negative={r.net < 0 ? 'true' : undefined}
                className={`py-1 text-right font-bold ${r.net < 0 ? 'text-red-700 dark:text-red-300' : 'text-content'}`}>
                {r.net < 0 ? '−' : ''}{Math.abs(r.net).toLocaleString('ja-JP')}
              </td>
              <td className="py-1 text-right text-[11px] text-content-tertiary" data-testid={`cash-top-io-${r.denom}`}>
                {r.in > 0 || r.out > 0 ? t('cashDaily.b2.io', { in: r.in.toLocaleString('ja-JP'), out: r.out.toLocaleString('ja-JP') }) : ''}
              </td>
              <td className={`py-1 pr-2 text-right ${r.amount < 0 ? 'text-red-700 dark:text-red-300' : 'text-content-secondary'}`}>{r.amount === 0 ? '' : signedYen(r.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {moved.length === 0 && !showAll && (
        <p className="px-2 text-xs text-content-tertiary" data-testid="cash-top-grid-empty">{t('cashDaily.b2d.gridEmpty')}</p>
      )}
      {moved.length < all.length && (
        <button type="button" onClick={() => setShowAll(v => !v)} data-testid="cash-top-grid-toggle" aria-expanded={showAll}
          className="self-start text-xs font-semibold text-blue-700 underline-offset-2 hover:underline dark:text-blue-300">
          {t(showAll ? 'cashDaily.b2d.showMoved' : 'cashDaily.b2d.showAll', { count: all.length })}
        </button>
      )}
      {hasNegative(today) && (
        <p data-no-jump="tail" role="status" data-testid="cash-top-negative" className="rounded-md bg-red-50 px-2 py-1 text-xs font-semibold text-red-800 dark:bg-red-950/40 dark:text-red-200">
          {t('cashDaily.b2.negativeWarn')}
        </p>
      )}
    </div>
  );
}
