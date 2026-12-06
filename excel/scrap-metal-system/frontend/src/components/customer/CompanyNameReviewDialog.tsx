import { useEffect, useMemo, useState } from 'react';
import { Badge, Button, Modal } from '../ui';
import { useI18n } from '../../i18n/useI18n';
import { ntaApi, type CompanyNameReviewList } from '../../api/nta';
import { getApiErrorMessage } from '../../api/client';
import {
  REVIEW_GRADES, filterReviewRows, reasonKeys, renamedSinceCheck, reviewProgress, sameAsOfficial,
  type ReviewFilter, type ReviewGrade,
} from '../../utils/companyNameReview';

const GRADE_BADGE: Record<ReviewGrade, 'emerald' | 'blue' | 'amber' | 'gray'> = {
  HIGH: 'emerald', MEDIUM: 'blue', CHECK: 'amber', NOT_FOUND: 'gray',
};

/**
 * 既存の法人客の社名を国税庁で点検した一覧（BOARD #55/#61 ④・草稿 v2 の表）。
 * <b>読むだけ</b> —— ここから顧客は書き換えない（大王 09-26「先只读，给大王看」）。国税庁へも出ない。
 */
export default function CompanyNameReviewDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const [list, setList] = useState<CompanyNameReviewList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<ReviewFilter>('ALL');

  useEffect(() => {
    let alive = true;
    ntaApi.companyNameReviews()
      .then((r) => { if (alive) setList(r.data); })
      .catch((e) => { if (alive) setError(getApiErrorMessage(e, t('nta.review.loadFailed'))); });
    return () => { alive = false; };
  }, [t]);

  const rows = useMemo(() => (list ? filterReviewRows(list.rows, filter) : []), [list, filter]);
  const progress = list ? reviewProgress(list) : null;

  return (
    <Modal title={t('nta.review.title')} ariaLabel={t('nta.review.title')} maxWidth="max-w-6xl" mobileFull onClose={onClose}>
      <div className="space-y-3 p-4 md:p-6" data-testid="company-name-review">
        <p className="text-sm text-content-secondary">{t('nta.review.readOnly')}</p>
        {error && <p className="rounded-lg border accent-amber-border accent-amber-bg p-3 text-sm accent-amber">{error}</p>}
        {!list && !error && <p className="text-sm text-content-tertiary">{t('nta.review.loading')}</p>}
        {progress && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-line bg-surface-alt px-3 py-2 text-sm tabular-nums" data-testid="company-name-review-progress">
            <span>{t('nta.review.progress', { scanned: progress.scanned, total: progress.total, corporate: progress.corporate })}</span>
            <span>{t('nta.review.today', { remaining: progress.remainingToday, limit: progress.dailyLimit })}</span>
            {progress.ai && (
              <span data-testid="company-name-review-ai">
                {t('nta.review.ai', { remaining: progress.ai.remaining, limit: progress.ai.limit, business: progress.ai.businessLimit })}
              </span>
            )}
            <span className={progress.state === 'RUNNING' ? 'text-content' : 'accent-amber font-semibold'}>
              {t(`nta.review.state.${progress.state}` as const)}
            </span>
          </div>
        )}
        {list && (
          <div className="flex flex-wrap gap-2" role="group" aria-label={t('nta.review.filter')}>
            {(['ALL', ...REVIEW_GRADES] as ReviewFilter[]).map((g) => (
              <Button key={g} size="sm" variant={filter === g ? 'primary' : 'secondary'} onClick={() => setFilter(g)}>
                {g === 'ALL' ? t('nta.review.filterAll') : t(`nta.review.grade.${g}` as const)}
                {g !== 'ALL' && <span className="ml-1 tabular-nums">{list.countsByGrade[g] ?? 0}</span>}
              </Button>
            ))}
          </div>
        )}
        {list && rows.length === 0 && <p className="text-sm text-content-tertiary">{t('nta.review.empty')}</p>}
        {rows.length > 0 && (
          <div className="overflow-x-auto rounded-lg border border-line">
            <table className="w-full min-w-[860px] text-sm">
              <thead className="bg-surface-alt text-left text-xs text-content-secondary">
                <tr>
                  <th className="px-3 py-2">{t('nta.review.col.current')}</th>
                  <th className="px-3 py-2">{t('nta.review.col.official')}</th>
                  <th className="px-3 py-2">{t('nta.review.col.address')}</th>
                  <th className="px-3 py-2">{t('nta.review.col.number')}</th>
                  <th className="px-3 py-2">{t('nta.review.col.grade')}</th>
                  <th className="px-3 py-2">{t('nta.review.col.reason')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((r) => (
                  <tr key={r.customerId} className="align-top">
                    <td className="px-3 py-2">
                      <div className="font-medium text-content">{r.currentName}</div>
                      {renamedSinceCheck(r) && (
                        <div className="text-xs accent-amber">{t('nta.review.renamed', { name: r.checkedName })}</div>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {r.officialName ?? '—'}
                      {sameAsOfficial(r) && <div className="text-xs text-content-tertiary">{t('nta.review.same')}</div>}
                    </td>
                    <td className="px-3 py-2 text-content-secondary">{r.address ?? '—'}</td>
                    <td className="px-3 py-2 tabular-nums">
                      {r.registrationNumber ?? '—'}
                      {r.invoiceRegistered === true && <div className="text-xs">{t('nta.candidate.registered')}</div>}
                      {r.invoiceRegistered === false && <div className="text-xs text-content-tertiary">{t('nta.candidate.notRegistered')}</div>}
                    </td>
                    <td className="px-3 py-2">
                      <Badge variant={GRADE_BADGE[r.grade]} size="sm">{t(`nta.review.grade.${r.grade}` as const)}</Badge>
                      {r.grade === 'CHECK' && (r.candidateCount ?? 0) > 1 && (
                        <div className="mt-1 text-xs text-content-tertiary">{t('nta.review.candidates', { count: r.candidateCount ?? 0 })}</div>
                      )}
                    </td>
                    <td className="px-3 py-2 text-xs text-content-secondary">
                      {reasonKeys(r.reasons).map((k) => t(`nta.review.reason.${k}` as const)).join('・')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Modal>
  );
}
