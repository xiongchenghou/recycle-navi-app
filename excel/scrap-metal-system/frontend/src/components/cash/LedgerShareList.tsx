import type { LedgerShareRow } from '../../utils/cashLedgerStats';
import type { TranslationKey } from '../../i18n/types';
import { useI18n } from '../../i18n/useI18n';

export interface LedgerShareListProps {
  rows: readonly LedgerShareRow[];
  /** 上位に入らなかった残り（クリックしても絞り込めない — 複数客をまとめた行のため） */
  others?: LedgerShareRow | null;
  /** クリックで連動絞込みを発火させたい行だけ渡す。無指定なら全行クリック不可（表示専用） */
  onSelect?: (row: LedgerShareRow) => void;
  /** 現在絞り込み中の key（ハイライト用） */
  selectedKey?: string | null;
  emptyText?: string;
}

/**
 * 行に出す文言。<b>`labelKey` を持つ行だけ訳す</b>。
 *
 * <p>🔴 `row.label` は<b>統計 CSV がそのまま書く日本語</b>なので、画面がそれを直接出すと
 * 中文・English の画面に日本語が出る（2026-09-20 に本番の中文 /ledger で
 * 「現金 / 月結 / 振込」が実際にそう出ていた）。かといって `label` を訳すと CSV が
 * 言語で変わってしまう。だから<b>訳せる行だけが `labelKey` を持つ</b>形にした。</p>
 *
 * <p>顧客名・品目名の行は `labelKey` を持たない —— あれは業務データで、
 * 訳す対象ではない（訳したら別の会社の名前になる）。</p>
 */
function shareRowLabel(row: LedgerShareRow, t: (key: TranslationKey) => string): string {
  return row.labelKey ? t(row.labelKey as TranslationKey) : row.label;
}

/** 構成比の一覧。バーの長さ = sharePercent。onSelect があれば行クリックで連動絞込みを発火する */
export function LedgerShareList({ rows, others, onSelect, selectedKey, emptyText }: LedgerShareListProps) {
  const { t, locale } = useI18n();
  const fmtYen = (n: number) => `¥${Math.round(n).toLocaleString(locale)}`;
  const empty = emptyText ?? t('ledger.chart.noData');
  const allRows = others ? [...rows, others] : rows;
  if (allRows.length === 0 || allRows.every((r) => r.count === 0)) {
    return <div className="text-sm text-content-tertiary py-4 text-center">{empty}</div>;
  }

  return (
    <div className="space-y-1.5">
      {allRows.map((row) => {
        const clickable = Boolean(onSelect) && row.key !== '__others__';
        const selected = selectedKey === row.key;
        return (
          <button
            key={row.key}
            type="button"
            disabled={!clickable}
            onClick={clickable ? () => onSelect!(row) : undefined}
            className={`system-action relative w-full text-left rounded-md overflow-hidden border transition-colors disabled:cursor-default ${
              selected
                ? 'accent-blue-border accent-blue-bg'
                : clickable
                  ? 'border-line hover:border-blue-300 hover:bg-surface-hover cursor-pointer'
                  : 'border-line'
            }`}
          >
            {/* 構成比の背景バー。z-0 に敷いて文字は z-10 で乗せる */}
            <div
              className="absolute inset-y-0 left-0 accent-blue-bg"
              style={{ width: `${Math.min(100, row.sharePercent)}%` }}
              aria-hidden="true"
            />
            <div className="relative z-10 flex items-center gap-2 px-2.5 py-1.5 max-md:min-h-touch">
              <span className="text-sm text-content truncate flex-1">{shareRowLabel(row, t)}</span>
              <span className="system-caption text-xs text-content-tertiary shrink-0">{t('ledger.chart.entryCount', { count: row.count })}</span>
              <span className="system-number text-sm font-semibold text-content tabular-nums shrink-0">{fmtYen(row.total)}</span>
              <span className="system-caption system-number text-xs text-content-tertiary tabular-nums shrink-0 w-10 text-right">
                {row.sharePercent.toFixed(0)}%
              </span>
            </div>
          </button>
        );
      })}
    </div>
  );
}
