import { useMemo, useState } from 'react';
import type { CustomerHistorySlip } from '../../types';
import type { TranslationKey } from '../../i18n';
import { useI18n } from '../../i18n/useI18n';
import { formatYen } from '../../utils/money';
import {
  rankProducts,
  sortProductRows,
  type ProductRankRow,
  type ProductRankSort,
  type ProductRankSortKey,
} from '../../utils/customerHistoryView';

/**
 * 品目別ランキング。「この客は何を持ってくる人か」を 1 画面で。
 *
 * <p><b>並び順はここだけの持ち物</b>（憶えない）。憶える視図状態
 *（`ViewState.sort`）は伝票一覧の 4 列と 1 対 1 で、こちらは 8 列あるため
 * 同じ器に入れると意味が食い違う。列を増やしたければここで増やす。</p>
 *
 * <p>作廃を 1 行も数えないのは `rankProducts` の口径。ここでは判断しない。</p>
 */

const COLUMNS: ReadonlyArray<{ key: ProductRankSortKey; labelKey: TranslationKey; align: string }> = [
  { key: 'product', labelKey: 'customerHistory.rank.product', align: 'text-left' },
  { key: 'slipCount', labelKey: 'customerHistory.rank.slipCount', align: 'text-right' },
  { key: 'lineCount', labelKey: 'customerHistory.rank.lineCount', align: 'text-right' },
  { key: 'weight', labelKey: 'customerHistory.rank.weight', align: 'text-right' },
  { key: 'amount', labelKey: 'customerHistory.rank.amount', align: 'text-right' },
  { key: 'avgUnitPrice', labelKey: 'customerHistory.rank.avgUnitPrice', align: 'text-right' },
  { key: 'lastUnitPrice', labelKey: 'customerHistory.rank.lastUnitPrice', align: 'text-right' },
  { key: 'lastDate', labelKey: 'customerHistory.rank.lastDate', align: 'text-left' },
];

function weightText(row: ProductRankRow): string {
  if (row.weights.length === 0) return '-';
  return row.weights.map(w => `${w.weight.toLocaleString('ja-JP')}${w.unit}`).join('・');
}

export default function CustomerHistoryProductRank({ slips }: { slips: CustomerHistorySlip[] }) {
  const { t } = useI18n();
  const [sort, setSort] = useState<ProductRankSort>({ key: 'amount', dir: 'desc' });

  const rows = useMemo(() => sortProductRows(rankProducts(slips), sort), [slips, sort]);

  const toggle = (key: ProductRankSortKey) =>
    setSort(prev => (prev.key === key ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'desc' }));

  return (
    <div className="flex-1 min-h-0 overflow-auto" data-testid="customer-history-rank">
      <table className="w-full text-2xs border-collapse">
        <thead className="sticky top-0 z-10 bg-surface-table-header text-content-secondary">
          <tr>
            {COLUMNS.map(col => (
              <th key={col.key} scope="col" className={`${col.align} px-2 py-1 font-semibold whitespace-nowrap`}>
                <button
                  type="button"
                  onClick={() => toggle(col.key)}
                  className="system-action max-md:min-h-touch inline-flex items-center hover:underline"
                >
                  {t(col.labelKey)}{sort.key === col.key ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={row.productName} className="border-b border-line text-content">
              <td className="px-2 py-1 max-w-[10rem] truncate">{row.productName}</td>
              <td className="px-2 py-1 text-right tabular-nums">{row.slipCount}</td>
              <td className="px-2 py-1 text-right tabular-nums">{row.lineCount}</td>
              <td className="px-2 py-1 text-right tabular-nums whitespace-nowrap">{weightText(row)}</td>
              <td className="px-2 py-1 text-right tabular-nums whitespace-nowrap">{formatYen(row.totalAmount)}</td>
              <td className="px-2 py-1 text-right tabular-nums whitespace-nowrap">
                {/* 単位が混ざる品目は平均単価を出さない。割った数字に意味が無いので、
                    「-」ではなく理由（単位混在）を出す —— 欠測と区別が付くように */}
                {row.avgUnitPrice != null
                  ? formatYen(row.avgUnitPrice)
                  : <span className="text-content-tertiary">{row.unitMixed ? t('customerHistory.rank.mixedUnits') : '-'}</span>}
              </td>
              <td className="px-2 py-1 text-right tabular-nums whitespace-nowrap">
                {row.lastUnitPrice != null ? formatYen(row.lastUnitPrice) : '-'}
              </td>
              <td className="px-2 py-1 whitespace-nowrap tabular-nums">{row.lastDate ?? '-'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
