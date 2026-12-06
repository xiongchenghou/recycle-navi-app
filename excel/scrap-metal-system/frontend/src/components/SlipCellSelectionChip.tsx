import { useI18n } from '../i18n/useI18n';
import type { CellSelectionSummary } from '../utils/slipCellSelection';

function fmt(n: number): string { return n.toLocaleString(undefined, { maximumFractionDigits: 2 }); }

/**
 * 選んだセルの 合計・平均・個数（明細の見出し条に出す小さな札。行選択の札と同じ枠）。純粋な表示 —— 押しても何も起きない。
 * 列をまたぐ・単位が混ざるときは個数だけ（kg と円を足さない）。
 */
export default function SlipCellSelectionChip({ summary }: { summary: CellSelectionSummary }) {
  const { t } = useI18n();
  const unit = summary.unit ? ` ${summary.unit}` : '';
  const full = summary.countOnly
    ? `${t('slip.cellSel.cells', { count: summary.cellCount })}  ${t('slip.cellSel.count')} ${summary.numericCount}  ${t('slip.cellSel.countOnly')}`
    : `${t('slip.cellSel.cells', { count: summary.cellCount })}  ${t('slip.cellSel.sum')} ${summary.sum === null ? '-' : fmt(summary.sum) + unit}  ${t('slip.cellSel.avg')} ${summary.avg === null ? '-' : fmt(summary.avg)}  ${t('slip.cellSel.count')} ${summary.numericCount}`;
  return (
    <div role="status" data-testid="cell-selection-sum" title={full}
      className="slip-row-selection-chip flex max-w-full min-w-0 items-center gap-3 overflow-hidden whitespace-nowrap rounded-lg border px-3 py-0.5 text-[13px] tabular-nums">
      <span className="shrink-0 text-xs font-bold">{t('slip.cellSel.cells', { count: summary.cellCount })}</span>
      {summary.countOnly ? (
        <>
          <span className="shrink-0">{t('slip.cellSel.count')} <b className="text-base">{summary.numericCount}</b></span>
          <span className="min-w-0 truncate text-[11px] opacity-80">{t('slip.cellSel.countOnly')}</span>
        </>
      ) : (
        <>
          <span className="shrink-0">{t('slip.cellSel.sum')} <b className="text-base">{summary.sum === null ? '-' : fmt(summary.sum) + unit}</b></span>
          <span className="shrink-0">{t('slip.cellSel.avg')} <b>{summary.avg === null ? '-' : fmt(summary.avg)}</b></span>
          <span className="shrink-0">{t('slip.cellSel.count')} <b>{summary.numericCount}</b></span>
        </>
      )}
      <span className="shrink-0 text-[11px] opacity-70">{t('slip.selection.hint')}</span>
    </div>
  );
}
