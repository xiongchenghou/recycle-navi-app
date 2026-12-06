import { useI18n } from '../i18n/useI18n';
import type { HistoryCellSummary } from '../utils/historyCellSelection';

const yen = (n: number) => `¥${n.toLocaleString()}`;

/**
 * 取引履歴で囲んだセルの 合計・平均・個数（表の見出し条の右・大王 2026-10-20）。開単頁の SlipCellSelectionChip と同じ枠。
 * 純粋な表示 —— 押しても何も起きない。仕入と売りが混ざれば分けて書き（平均なし）、作廃は数えずに件数だけ添える。
 */
export default function HistoryCellSelectionChip({ summary }: { summary: HistoryCellSummary }) {
  const { t } = useI18n();
  const cells = t('slip.cellSel.cells', { count: summary.cellCount });
  const voidNote = summary.voidExcluded > 0 ? t('history.cellSel.voidExcluded', { count: summary.voidExcluded }) : null;
  return (
    <div role="status" data-testid="history-cell-selection-sum"
      className="slip-row-selection-chip history-cell-selection-chip flex max-w-full min-w-0 items-center gap-3 overflow-hidden whitespace-nowrap rounded-lg border px-3 py-0.5 text-[13px] tabular-nums">
      <span className="shrink-0 text-xs font-bold">{cells}</span>
      {summary.kind === 'count' && (
        <>
          <span className="shrink-0">{t('slip.cellSel.count')} <b className="text-base">{summary.count}</b></span>
          <span className="min-w-0 truncate text-[11px] opacity-80">{t('slip.cellSel.countOnly')}</span>
        </>
      )}
      {summary.kind === 'amount' && (
        <>
          <span className="shrink-0">{t('slip.cellSel.sum')} <b className="text-base">{summary.sum === null ? '-' : yen(summary.sum)}</b></span>
          <span className="shrink-0">{t('slip.cellSel.avg')} <b>{summary.avg === null ? '-' : yen(summary.avg)}</b></span>
          <span className="shrink-0">{t('slip.cellSel.count')} <b>{summary.count}</b></span>
        </>
      )}
      {summary.kind === 'split' && (
        <>
          <span className="shrink-0" data-testid="history-cell-sum-purchase">
            {t('history.type.purchase')} <b className="text-base">{yen(summary.purchase.sum)}</b>{t('history.cellSel.partCount', { count: summary.purchase.count })}
          </span>
          <span className="shrink-0" data-testid="history-cell-sum-sale">
            {t('history.type.sale')} <b className="text-base">{yen(summary.sale.sum)}</b>{t('history.cellSel.partCount', { count: summary.sale.count })}
          </span>
        </>
      )}
      {voidNote && <span className="shrink-0 text-[11px] font-bold text-amber-700 dark:text-amber-400">{voidNote}</span>}
      <span className="shrink-0 text-[11px] opacity-70">{t('slip.selection.hint')}</span>
    </div>
  );
}
