import { useI18n } from '../i18n/useI18n';

/**
 * 続き伝票（BOARD #34）の表の飾り行。<b>判断は持たない</b> —— どの行の上下に出すかは
 * {@code hooks/useContinuationLayout} → {@code utils/slipContinuation} が決め、ここは描くだけ。
 */

/** 明細表の列数（# ・品名・総重量・皮重・ダスト・重量引・正味・単価・金額・消す） */
const COLS = 10;

export function ContinuationDividerRow({ seq, count }: { seq: number; count: number }) {
  const { t } = useI18n();
  return (
    <tr className="slip-continuation-divider" aria-label={t('slip.continuation.divider', { seq, count })}>
      <td colSpan={COLS} className="px-3 py-1 border-t-2 border-dashed border-blue-400 dark:border-blue-500 bg-blue-50/70 dark:bg-blue-950/30 text-xs font-bold text-blue-700 dark:text-blue-300">
        {t('slip.continuation.divider', { seq, count })}
      </td>
    </tr>
  );
}

export function ContinuationSubtotalRow({ seq, count, rows, amount }: { seq: number; count: number; rows: number; amount: number }) {
  const { t } = useI18n();
  return (
    <tr className="slip-continuation-subtotal">
      <td colSpan={COLS - 2} className="px-3 py-1 text-right text-xs text-content-secondary">
        {t('slip.continuation.subtotal', { seq, count, rows })}
      </td>
      {/* 金額と行末は明細の行と同じく右へ釘付け（位置は index.css の [data-pin]・right は列幅の CSS 変数） */}
      <td data-pin="amount" className="px-2 py-1 text-right text-sm font-semibold tabular-nums text-content-primary">¥{amount.toLocaleString()}</td>
      <td data-pin="clear" />
    </tr>
  );
}

/** 表の下: 「＋ 行を追加」と、2 枚以上のときの合計（緑・09-24 裁定） */
export function ContinuationFooter({ onAddRow, disabled, count, total }: {
  onAddRow: () => void; disabled: boolean; count: number; total: number;
}) {
  const { t } = useI18n();
  return (
    <div className="slip-continuation-footer flex items-center gap-3 px-3 py-1 border-t border-line">
      {/* 🔴 大王 2026-09-27「7 行以后可以持续往下」—— 小さな文字の連結だと見落とされた。はっきりした釦にし、
          8 行目から続きの伝票になることを説明文で横に出す（title だけでは見えない）。
          行の高さは変えない（一屏契約: 7 行が埋まったときだけ出る行・2026-09-26 実測の枠の中） */}
      <button type="button" onClick={onAddRow} disabled={disabled}
        className="rounded-md border border-blue-600 bg-blue-600 px-3 py-0 text-sm leading-5 font-bold text-white shadow-sm hover:bg-blue-700 disabled:opacity-40">
        {t('slip.continuation.addRow')}
      </button>
      {count <= 1 && (
        <span className="text-sm text-content-secondary">{t('slip.continuation.addRowHint')}</span>
      )}
      {count > 1 && (
        <span className="ml-auto text-base font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
          {t('slip.continuation.groupTotal', { count })}<span className="ml-3">¥{total.toLocaleString()}</span>
        </span>
      )}
    </div>
  );
}
