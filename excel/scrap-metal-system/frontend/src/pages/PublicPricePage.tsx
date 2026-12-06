import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Alert, Button, Card, Input, Spinner } from '../components/ui';
import {
  publicPriceApi,
  type PublicPriceCandidate,
  type PublicPriceDiffRow,
  type PublicPriceStatus,
  type PublicationPreview,
  type RevisionGap,
  type RollbackTarget,
} from '../api/publicPrices';
import { getApiErrorMessage } from '../api/client';
import {
  changedItemCount,
  formatDiffValue,
  groupDiff,
  previewIsExpired,
  previewSecondsLeft,
  publishBlockers,
  publisherSummary,
} from '../utils/publicPrice';
import PageHeader from '../components/PageHeader';
import { useI18n } from '../i18n/useI18n';
import LoadFailedPanel from '../components/ui/LoadFailedPanel';
import StaleNotice from '../components/ui/StaleNotice';

/**
 * 官网公開価格の編制と発布（C2）。
 *
 * <p>判断は {@code utils/publicPrice.ts} に出してテストで固定してある
 * （このプロジェクトにはレンダリングテストが無いので、条件を JSX に埋めると誰も守れない）。
 * ここは「取ってきて、並べて、押させる」だけに寄せる。</p>
 *
 * <p>二段確認は<b>服务端が強制する</b>。ここの確認ダイアログは二段目ではない ——
 * 二段目は「服务端が発行した previewId を添えて別の命令を送る」ことそのもの。</p>
 */
export default function PublicPricePage() {
  const { locale, t } = useI18n();
  const [status, setStatus] = useState<PublicPriceStatus | null>(null);
  const [candidate, setCandidate] = useState<PublicPriceCandidate | null>(null);
  const [diff, setDiff] = useState<PublicPriceDiffRow[]>([]);
  const [preview, setPreview] = useState<PublicationPreview | null>(null);
  const [reason, setReason] = useState('');
  const [commandId, setCommandId] = useState<string | null>(null);
  const [targets, setTargets] = useState<RollbackTarget[]>([]);
  const [gaps, setGaps] = useState<RevisionGap[]>([]);
  const [, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [lastOk, setLastOk] = useState<Date | null>(null);
  const [now, setNow] = useState(new Date());

  const reload = useCallback(async () => {
    try {
      const [s, t, g] = await Promise.all([
        publicPriceApi.getStatus(),
        publicPriceApi.getRollbackTargets(),
        publicPriceApi.getRevisionGaps(),
      ]);
      setStatus(s.data);
      setTargets(t.data);
      setGaps(g.data);
      setLoadFailed(false);
      setLastOk(new Date());
    } catch {
      // 読めないのを「対象なし／0 件」と見せない
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  // preview の残り時間を出すため 1 秒ごとに時計を進める（preview が在るときだけ）
  useEffect(() => {
    if (!preview) return;
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, [preview]);

  const blockers = publishBlockers(status, t);
  const loadDiff = async (candidateId: string) => {
    const res = await publicPriceApi.getDiff(candidateId);
    setDiff(res.data);
  };

  const withBusy = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast.error(getApiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const createDraft = () =>
    withBusy(async () => {
      const res = await publicPriceApi.createDraft();
      setCandidate(res.data);
      setPreview(null);
      setCommandId(null);
      await loadDiff(res.data.candidateId);
      toast.success(t('publicPrice.toast.draftCreated'));
    });

  const createRollback = (revision: number) =>
    withBusy(async () => {
      const res = await publicPriceApi.createRollbackCandidate(revision);
      setCandidate(res.data);
      setPreview(null);
      setCommandId(null);
      await loadDiff(res.data.candidateId);
      toast.success(t('publicPrice.toast.rollbackCreated', { revision }));
    });

  const issuePreview = () =>
    withBusy(async () => {
      if (!candidate) return;
      const res = await publicPriceApi.issuePreview(candidate.candidateId);
      setPreview(res.data);
      // commandId は<b>ここで一度だけ</b>作る。再送でも同じ値を使い回すことで
      // 「応答が失われたのでもう一度押した」が 2 本目の発布にならない
      setCommandId(crypto.randomUUID());
      setNow(new Date());
      toast.success(t('publicPrice.toast.previewIssued'));
    });

  const confirmPublication = () =>
    withBusy(async () => {
      if (!preview || !commandId) return;
      const res = await publicPriceApi.confirm(preview.previewId, reason, commandId);
      toast.success(
        t('publicPrice.toast.revisionFrozen', {
          revision: res.data.revision,
          bytes: res.data.rawBodyBytes,
        }),
      );
      setPreview(null);
      setCandidate(null);
      setDiff([]);
      setReason('');
      setCommandId(null);
      await reload();
    });

  if (loading) {
    return (
      <div className="p-6 flex items-center gap-2 text-content">
        <Spinner /> {t('publicPrice.loading')}
      </div>
    );
  }

  if (loadFailed && !status) {
    return (
      <div className="system-page" data-system-page="PublicPricePage">
        <PageHeader title={t('publicPrice.title')} subtitle={t('publicPrice.subtitle')} />
        <div className="px-4 pb-4 md:px-6 md:pb-6 max-w-6xl">
          <Card><LoadFailedPanel testId="public-price-load-failed" onRetry={() => { void reload(); }} /></Card>
        </div>
      </div>
    );
  }

  return (
    <div className="system-page" data-system-page="PublicPricePage">
      <PageHeader
        title={t('publicPrice.title')}
        subtitle={t('publicPrice.subtitle')}
      />
      <StaleNotice show={loadFailed} at={lastOk} onRetry={() => { void reload(); }} testId="public-price-stale" />
      {/* ⚠️ `max-w-6xl` に `mx-auto` は付けない — このページは元から左詰めで、
          中央寄せにすると見出し（max-w の外）と本文の左端が離れる。 */}
      <div className="px-4 pb-4 md:px-6 md:pb-6 space-y-4 max-w-6xl">

      <Alert variant="warning">
        <div className="font-semibold">{t('publicPrice.maintenance.title')}</div>
        <p className="mt-1 text-sm">{t('publicPrice.maintenance.note')}</p>
      </Alert>

      {/* ── なぜ今は発布できないのか。押せない理由を必ず文字で出す ── */}
      {blockers.length > 0 && (
        <Alert variant="warning">
          <div className="font-semibold mb-1">{t('publicPrice.blockers.title')}</div>
          <ul className="list-disc pl-5 space-y-1 text-sm">
            {blockers.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </Alert>
      )}

      <Card className="p-4">
        <h2 className="font-semibold text-content mb-2">{t('publicPrice.status.title')}</h2>
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 text-sm text-content">
          <Row label={t('publicPrice.status.mapping')}>
            {status?.mappingState}
            {status?.mappingVersion ? ` / ${status.mappingVersion}` : ''}{t('publicPrice.status.mappedCount', { count: status?.mappedItemCount ?? 0, total: 18 })}
          </Row>
          <Row label={t('publicPrice.status.controlledVersion')}>{status?.controlledPriceVersion}</Row>
          <Row label={t('publicPrice.status.websiteBaseline')}>
            {status?.websiteReady
              ? `epoch ${status.publisherEpoch} / revision ${status.baseRevision} / ${status.baseChecksum?.slice(0, 22)}…`
              : t('publicPrice.status.websiteUnavailable')}
          </Row>
          <Row label={t('publicPrice.status.head')}>
            {status?.headStatus
              ? `${status.headStatus}（revision ${status.headRevision ?? '-'}）`
              : t('publicPrice.status.none')}
          </Row>
          <Row label={t('publicPrice.status.publisher')}>{publisherSummary(status, t)}</Row>
          <Row label={t('publicPrice.status.gaps')}>{gaps.length}</Row>
        </dl>
      </Card>

      {/* ── 草稿と差異 ── */}
      <Card className="p-4">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 className="font-semibold text-content">{t('publicPrice.draft.title')}</h2>
          <Button size="sm" disabled onClick={createDraft}>
            {t('publicPrice.draft.create')}
          </Button>
        </div>
        {candidate && (
          <p className="text-sm text-content-secondary mt-2">
            {t('publicPrice.draft.summary', {
              candidate: candidate.candidateId.slice(0, 8),
              kind: candidate.kind,
              version: candidate.sourceVersion,
              checksum: candidate.checksum.slice(0, 22),
            })}
            {candidate.rollbackOfRevision !== null &&
              ` / ${t('publicPrice.draft.rollbackTarget', {
                revision: candidate.rollbackOfRevision,
              })}`}
            <br />
            {t('publicPrice.draft.changedCount', { count: changedItemCount(diff) })}
          </p>
        )}
        {diff.length > 0 && (
          <div className="system-data-region overflow-x-auto mt-3">
            <table className="system-table min-w-full text-sm">
              <thead>
                <tr className="text-content-secondary text-left">
                  <th className="py-1 pr-3">{t('publicPrice.diff.publicItem')}</th>
                  <th className="py-1 pr-3">{t('publicPrice.diff.field')}</th>
                  <th className="py-1 pr-3">{t('publicPrice.diff.current')}</th>
                  <th className="py-1 pr-3">{t('publicPrice.diff.draft')}</th>
                </tr>
              </thead>
              <tbody>
                {groupDiff(diff).map((group) =>
                  group.rows.map((row, i) => (
                    <tr
                      key={`${group.slug}-${row.field}`}
                      className={row.activeValue !== row.candidateValue ? 'bg-amber-500/10' : undefined}
                    >
                      <td className="py-1 pr-3 text-content">
                        {i === 0 ? (
                          <span className="font-medium">
                            {group.slug}
                            {group.changed && <span className="ml-1 text-amber-600">●</span>}
                          </span>
                        ) : null}
                      </td>
                      <td className="py-1 pr-3 text-content-secondary">{row.field}</td>
                      <td className="py-1 pr-3 text-content">{formatDiffValue(row.activeValue, t)}</td>
                      <td className="py-1 pr-3 text-content">{formatDiffValue(row.candidateValue, t)}</td>
                    </tr>
                  )),
                )}
              </tbody>
            </table>
            <p className="system-note text-xs text-content-secondary mt-2">
              {t('publicPrice.diff.completeNote')}
            </p>
          </div>
        )}
      </Card>

      {/* ── 二段確認 ── */}
      {candidate && (
        <Card className="p-4 space-y-3">
          <h2 className="font-semibold text-content">{t('publicPrice.confirm.title')}</h2>
          {!preview ? (
            <Button disabled onClick={issuePreview}>
              {t('publicPrice.confirm.issuePreview')}
            </Button>
          ) : (
            <>
              <p className="text-sm text-content">
                {t('publicPrice.confirm.preview', {
                  preview: preview.previewId.slice(0, 8),
                  actor: preview.actorLoginCode,
                  seconds: Math.max(0, previewSecondsLeft(preview.expiresAt, now)),
                })}
                {previewIsExpired(preview.expiresAt, now) && (
                  <span className="text-red-600 font-semibold ml-1">
                    {t('publicPrice.confirm.expired')}
                  </span>
                )}
              </p>
              <Input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={t('publicPrice.confirm.reason')}
              />
              <Button
                variant="danger"
                disabled
                onClick={confirmPublication}
              >
                {t('publicPrice.confirm.publish')}
              </Button>
              <p className="system-note text-xs text-content-secondary">
                {t('publicPrice.confirm.note')}
              </p>
            </>
          )}
        </Card>
      )}

      {/* ── 回滚 ── */}
      <Card className="p-4">
        <h2 className="font-semibold text-content mb-2">{t('publicPrice.rollback.title')}</h2>
        {targets.length === 0 ? (
          <p className="text-sm text-content-secondary">{t('publicPrice.rollback.empty')}</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {targets.map((target) => (
              <li key={target.revision} className="flex items-center justify-between gap-3 flex-wrap">
                <span className="text-content">
                  revision {target.revision} / {new Date(target.effectiveAt).toLocaleString(locale)} /{' '}
                  {target.actorLoginCode} / {target.reason}
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled
                  onClick={() => createRollback(target.revision)}
                >
                  {t('publicPrice.rollback.create')}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* ── 監査可能な欠番 ── */}
      {gaps.length > 0 && (
        <Card className="p-4">
          <h2 className="font-semibold text-content mb-2">{t('publicPrice.gaps.title')}</h2>
          <p className="text-sm text-content-secondary mb-2">{t('publicPrice.gaps.note')}</p>
          <ul className="text-sm space-y-1">
            {gaps.map((g) => (
              <li key={g.revision} className="text-content">
                revision {g.revision} / {g.actorLoginCode} /{' '}
                {g.abandonReason ?? t('publicPrice.gaps.noReason')}
              </li>
            ))}
          </ul>
        </Card>
      )}
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-content-secondary">{label}</dt>
      <dd className="text-content">{children}</dd>
    </>
  );
}
