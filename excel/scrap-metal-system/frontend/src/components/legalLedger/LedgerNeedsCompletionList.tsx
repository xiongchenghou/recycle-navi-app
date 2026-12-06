import { Link } from 'react-router-dom';
import type { LedgerNeedsCompletionRow } from '../../api/legalLedger';
import { useI18n } from '../../i18n/useI18n';
import { formatYen } from '../../utils/money';
import { buildHistoryUrl } from '../../utils/historyLinks';

/**
 * 裁定 92: 強制印刷で「未確認・要補完」のままの伝票の一覧。件数が多くても頁を伸ばさない（枠の中で流す）。
 * 伝票が物理削除された行は開けないので番号だけ出し、削除済みと言う。
 */
export function LedgerNeedsCompletionList({ rows }: { rows: LedgerNeedsCompletionRow[] }) {
  const { t } = useI18n();
  return (
    <section data-testid="legal-ledger-needs-completion" className="rounded-xl border border-line bg-surface-card px-4 py-4">
      <h2 className="text-sm font-semibold text-content">
        {t('legalLedger.needsCompletion.heading', { count: String(rows.length) })}
      </h2>
      <p className="mt-1 text-xs text-content-secondary">{t('legalLedger.needsCompletion.lead')}</p>
      <div className="mt-3 max-h-64 overflow-auto">
        <table className="w-full text-left text-xs text-content">
          <thead className="sticky top-0 bg-surface-card text-content-secondary">
            <tr>
              <th className="py-1 pr-3 font-medium">{t('legalLedger.needsCompletion.col.slipNo')}</th>
              <th className="py-1 pr-3 font-medium">{t('legalLedger.needsCompletion.col.date')}</th>
              <th className="py-1 pr-3 font-medium">{t('legalLedger.needsCompletion.col.name')}</th>
              <th className="py-1 pr-3 text-right font-medium">{t('legalLedger.needsCompletion.col.amount')}</th>
              <th className="py-1 font-medium">{t('legalLedger.needsCompletion.col.reason')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.slipId ?? 'deleted'}-${r.slipNo}`} className="border-t border-line">
                <td className="py-1 pr-3">
                  {r.slipId === null ? r.slipNo : (
                    <Link className="text-blue-700 underline dark:text-blue-300" to={buildHistoryUrl({ slipNo: r.slipNo })}>{r.slipNo}</Link>
                  )}
                </td>
                <td className="py-1 pr-3">{r.transactedOn}</td>
                <td className="py-1 pr-3">{r.counterpartyName}</td>
                <td className="py-1 pr-3 text-right">{formatYen(r.totalAmount)}</td>
                <td className="py-1">
                  {r.reasonText}
                  {r.slipId === null && `（${t('legalLedger.needsCompletion.deleted')}）`}
                  {r.slipStatus === 'VOID' && `（${t('legalLedger.needsCompletion.void')}）`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** 一覧を読めなかったとき。隠すと「0 件」と同じに見え、補うべき伝票が在るのに気づけない（台帳の他の欄は使える） */
export function LedgerNeedsCompletionFailed({ onRetry }: { onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <section data-testid="legal-ledger-needs-completion-failed" role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface-card px-4 py-4">
      <p className="text-sm text-content">{t('legalLedger.needsCompletion.failed')}</p>
      <button type="button" onClick={onRetry} className="system-action max-md:min-h-touch min-h-10 shrink-0 rounded-lg border border-line bg-surface-card px-3 text-xs font-semibold text-content">
        {t('legalLedger.needsCompletion.retry')}
      </button>
    </section>
  );
}
