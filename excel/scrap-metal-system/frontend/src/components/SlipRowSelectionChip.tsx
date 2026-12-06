import { useI18n } from '../i18n/useI18n';
import type { RowSelectionSummary } from '../utils/slipRowSelection';

function quantityText(unit: string, quantity: number): string {
  return `${quantity.toLocaleString(undefined, { minimumFractionDigits: unit === 'kg' ? 1 : 0, maximumFractionDigits: 2 })} ${unit}`;
}

/**
 * 選んだ行の合計（明細の見出し条に出す小さな札）。純粋な表示 —— 押しても何も起きない。
 * 単位が混ざるときは単位ごとに分けて出し、総重量は出さない（数量単位の行に総重量は無い）。
 */
export default function SlipRowSelectionChip({ summary }: { summary: RowSelectionSummary }) {
  const { t } = useI18n();
  const netText = summary.net.map(n => quantityText(n.unit, n.quantity)).join(' ・ ');
  const grossText = summary.gross !== null ? quantityText('kg', summary.gross) : null;
  // 札の全文（切れたときに title で読める）
  const full = [t('slip.selection.rows', { count: summary.rowCount }), `${t('slip.selection.amount')} ¥${summary.amount.toLocaleString()}`,
    netText && `${t('slip.selection.net')} ${netText}`, grossText && `${t('slip.selection.gross')} ${grossText}`].filter(Boolean).join('  ');
  return (
    <div
      role="status"
      data-testid="row-selection-sum"
      title={full}
      /* 🔴 見出し条の高さを増やさない: 1 行・はみ出す分は正味の欄を省略記号で切る（折り返さない） */
      className="slip-row-selection-chip flex max-w-full min-w-0 items-center gap-3 overflow-hidden whitespace-nowrap rounded-lg border px-3 py-0.5 text-[13px] tabular-nums"
    >
      <span className="shrink-0 text-xs font-bold">{t('slip.selection.rows', { count: summary.rowCount })}</span>
      <span className="shrink-0">{t('slip.selection.amount')} <b className="text-base">¥{summary.amount.toLocaleString()}</b></span>
      {netText && (
        <span className="min-w-0 truncate">{t('slip.selection.net')} <b>{netText}</b></span>
      )}
      {grossText && (
        <span className="shrink-0">{t('slip.selection.gross')} <b>{grossText}</b></span>
      )}
      <span className="shrink-0 text-[11px] opacity-70">{t('slip.selection.hint')}</span>
    </div>
  );
}
