import { useState } from 'react';
import type { LedgerProductSummaryRow } from '../../types';
import QuantityBreakdownView from '../QuantityBreakdownView';
import UnitAverageView from '../UnitAverageView';
import { useI18n } from '../../i18n/useI18n';

const fmtYen = (n: number) => `¥${Math.round(n).toLocaleString('ja-JP')}`;

export interface LedgerProductSummaryListProps {
  rows: readonly LedgerProductSummaryRow[];
  onSelect?: (row: LedgerProductSummaryRow) => void;
  selectedKey?: string | null;
  emptyText?: string;
}

/**
 * 品目別集計（重量・金額・加重平均単価）。後端 {@code /cash/ledger/product-summary} が
 * 実数を返す — 前端で按分した金額を作らない（計画書の関鍵陷阱⑤）。
 */
export function LedgerProductSummaryList({ rows, onSelect, selectedKey, emptyText }: LedgerProductSummaryListProps) {
  const { t } = useI18n();
  const [showAll, setShowAll] = useState(false);
  // 既定値は hook 経由なので引数の既定値には書けない（呼び出し側が渡した文言は尊重する）
  const empty = emptyText ?? t('ledger.chart.noData');
  if (rows.length === 0) {
    return <div className="text-sm text-content-tertiary py-4 text-center">{empty}</div>;
  }

  return (
    <div className="space-y-1.5">
      {(showAll ? rows : rows.slice(0, 20)).map((row) => {
        const key = `${row.productName}::${row.unit}`;
        const selected = selectedKey === row.productName;
        const clickable = Boolean(onSelect);
        return (
          <button
            key={key}
            type="button"
            disabled={!clickable}
            onClick={clickable ? () => onSelect!(row) : undefined}
            aria-pressed={clickable ? selected : undefined}
            className={`system-action w-full min-w-0 min-h-12 p-3 lg:grid lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.2fr)] lg:items-start lg:gap-4 rounded-lg border text-left transition-colors disabled:cursor-default ${
              selected
                ? 'accent-blue-border accent-blue-bg'
                : clickable
                  ? 'border-line hover:border-blue-300 hover:bg-surface-hover cursor-pointer'
                  : 'border-line'
            }`}
          >
            <div className="flex flex-col items-stretch gap-2 lg:contents">
              <span className="min-w-0 lg:order-1 text-base font-medium leading-relaxed text-content [overflow-wrap:anywhere]">{row.productName}
                <span className="block mt-1 text-sm font-normal text-content-secondary">{t('quantityStats.lineCount', { count: row.count })}</span>
              </span>
              <span className="min-w-0 lg:order-3 text-base font-semibold text-content tabular-nums [overflow-wrap:anywhere]">{fmtYen(row.totalAmount)}</span>
            </div>
            <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3 lg:contents">
              <div className="min-w-0 lg:order-2"><p className="mb-1 text-sm text-content-secondary">{t('quantityStats.column')}</p><QuantityBreakdownView breakdown={row.quantityBreakdown} compact /></div>
              <div className="min-w-0 lg:order-4"><p className="mb-1 text-sm text-content-secondary">{t('quantityStats.unitAverage')}</p><UnitAverageView averages={row.unitAverages} excluded={row.excludedAmounts} /></div>
            </div>
          </button>
        );
      })}
      {rows.length > 20 && (
        <button type="button" className="system-action w-full min-h-12 rounded-md border border-line px-3 text-base text-content" onClick={() => setShowAll(value => !value)}>
          {showAll ? t('quantityStats.lessProducts') : t('quantityStats.moreProducts', { count: rows.length - 20 })}
        </button>
      )}
    </div>
  );
}
