import { useI18n } from '../../i18n/useI18n';
import { yen } from '../../utils/cashDaily';
import { STAMP_DUTY_AMOUNT } from '../../utils/slipCashAdjustments';
import type { CashSpentRow } from '../../types/cashDaily';
import { clockTime } from '../../utils/cashDailyPage';

/**
 * ③ 今日の買取で払った現金（伝票から自動・読み取り専用）。大王 2026-10-07（artifact 版 9）の五列:
 * 時刻｜お客様・品目・担当｜伝票合計｜印紙｜払った現金。
 * 🔴 ledgerAmount（伝票合計）・stampDeduction（印紙）・amount（払った現金）は<b>サーバが返した値をそのまま</b>見せる
 * （画面で印紙の要否を判定・計算しない。5 万円超は束の合計で判定され、束の第 1 伝票の行にだけ ¥200 が付く）。
 */
export default function CashSpentTable({ rows, total, stampDeductionTotal, v3 = false }: {
  rows: readonly CashSpentRow[];
  /** 払った現金（印紙を引いた後）の合計 */
  total: number;
  stampDeductionTotal: number;
  /**
   * v3（大王 2026-10-18）: 伝票合計で見せる。印紙代は差し引きではなく「決算時に取り出す額」なので負号を付けず、
   * 最後は「合計（N 件）｜伝票合計｜印紙代（件数）｜渡した現金」の一行。v2 以前の日は従来の小計と式
   */
  v3?: boolean;
}) {
  const { t } = useI18n();
  const stamped = rows.filter(r => r.stampDeduction > 0).length;
  const grossTotal = rows.reduce((sum, r) => sum + r.ledgerAmount, 0);
  const stampText = (amount: number) => (v3 ? yen(amount) : `−${yen(amount)}`);
  return (
    <div>
      <table className="w-full tabular-nums" data-testid="cash-spent-table">
        <thead>
          <tr className="text-[11px] text-content-tertiary">
            <th className="px-2 py-1 text-left font-semibold">{t('cashDaily.b3.time')}</th>
            <th className="px-2 py-1 text-left font-semibold">{t('cashDaily.b3.who')}</th>
            <th className="px-2 py-1 text-right font-semibold">{t('cashDaily.b3.total')}</th>
            <th className="px-2 py-1 text-right font-semibold">{t(v3 ? 'cashDaily.b3.stampColV3' : 'cashDaily.b3.stampCol')}</th>
            <th className="px-2 py-1 text-right font-semibold">{t(v3 ? 'cashDaily.b3.paidV3' : 'cashDaily.b3.paid')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.ledgerId} className="border-t border-line align-top text-[12.5px]">
              <td className="px-2 py-1 text-content-secondary">{clockTime(r.time)}</td>
              <td className="px-2 py-1">
                <b className="text-content">{r.customerName}</b><br />
                <span className="text-xs text-content-tertiary">{r.slipNo}・{r.itemsSummary}・{r.operatorName}</span>
                {r.suspectedSameTransaction && (
                  <><br /><span className="mt-0.5 inline-block rounded-md bg-amber-100 px-2 text-xs font-bold text-amber-900 dark:bg-amber-950/50 dark:text-amber-200" data-testid={`spent-suspect-${r.ledgerId}`}>
                    {t('cashDaily.b3.suspect', { count: r.suspectedSameTransaction.bundles, total: yen(r.suspectedSameTransaction.total) })}
                  </span></>
                )}
              </td>
              <td className="whitespace-nowrap px-2 py-1 text-right text-content-secondary" data-testid={`spent-total-${r.ledgerId}`}>{yen(r.ledgerAmount)}</td>
              <td className="whitespace-nowrap px-2 py-1 text-right font-bold text-amber-700 dark:text-amber-300" data-testid={`spent-stamp-${r.ledgerId}`}>
                {r.stampDeduction > 0 ? stampText(r.stampDeduction) : ''}
              </td>
              <td className="whitespace-nowrap px-2 py-1 text-right font-bold text-content" data-testid={`spent-paid-${r.ledgerId}`}>{yen(r.amount)}</td>
            </tr>
          ))}
          {v3 && (
            <tr className="border-t border-line bg-surface-alt align-top text-[12.5px] font-bold" data-testid="spent-total-row">
              <td colSpan={2} className="px-2 py-1 text-content">{t('cashDaily.b3.totalRow', { count: rows.length })}</td>
              <td className="whitespace-nowrap px-2 py-1 text-right text-base font-extrabold text-content" data-testid="spent-total-gross">{yen(grossTotal)}</td>
              <td className="whitespace-nowrap px-2 py-1 text-right text-amber-700 dark:text-amber-300" data-testid="spent-total-stamp">
                {stampDeductionTotal > 0 && <>{yen(stampDeductionTotal)}<br /><span className="text-xs font-normal text-content-tertiary">{t('cashDaily.b3.stampCount', { count: stamped })}</span></>}
              </td>
              <td className="whitespace-nowrap px-2 py-1 text-right text-content" data-testid="spent-total-net">{yen(total)}</td>
            </tr>
          )}
          {!v3 && stampDeductionTotal > 0 && (
            <tr className="border-t border-line bg-surface-alt text-[12.5px]" data-testid="spent-stamp-subtotal">
              <td colSpan={3} className="px-2 py-1 font-bold text-content">{t('cashDaily.b3.stampSubtotal')}</td>
              <td className="whitespace-nowrap px-2 py-1 text-right font-extrabold text-amber-700 dark:text-amber-300">
                {t('cashDaily.b3.stampSubtotalValue', { amount: yen(stampDeductionTotal), count: stamped })}
              </td>
              <td className="whitespace-nowrap px-2 py-1 text-right font-bold text-content">{yen(total)}</td>
            </tr>
          )}
          {!v3 && <tr className="border-t border-line bg-surface-alt text-[12.5px]" data-testid="spent-formula">
            <td colSpan={5} className="px-2 py-1.5">
              <span className="flex flex-wrap items-baseline gap-x-2">
                <span>{t('cashDaily.b3.formulaTotal')}</span><b>{yen(grossTotal)}</b>
                <span className="text-content-tertiary">−</span>
                <span>{t('cashDaily.b3.formulaStamp')}</span><b>{t('cashDaily.b3.formulaTimes', { count: stamped, unit: yen(stamped > 0 ? stampDeductionTotal / stamped : STAMP_DUTY_AMOUNT) })}</b>
                <span className="text-content-tertiary">＝</span>
                <span>{t('cashDaily.b3.formulaNet')}</span><b data-testid="spent-formula-net">{yen(total)}</b>
              </span>
            </td>
          </tr>}
        </tbody>
      </table>
      <p className="px-3 py-1.5 text-xs text-content-tertiary">{t(v3 ? 'cashDaily.b3.hintV3' : 'cashDaily.b3.hint2', { count: rows.length })}</p>
    </div>
  );
}
