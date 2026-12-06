import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Alert, Button, Card, Input } from '../ui';
import { useI18n } from '../../i18n/useI18n';
import { getApiErrorMessage } from '../../api/client';
import { idDocumentIntakeApi, type StrandedIntake } from '../../api/idDocuments';
import type { TranslationKey } from '../../i18n/types';
import LoadFailedPanel from '../ui/LoadFailedPanel';
import {
  FORCE_REASON_MIN_LENGTH,
  canSubmitForce,
  canSubmitHandOver,
  countStranded,
  defaultSelectedIds,
  outcomeKey,
  strandedReasonKey,
  tallyOutcomes,
} from '../../utils/strandedIntake';

/**
 * 宙に浮いた写しを拾い直す一区画（設定 → 受付端末の下）。
 *
 * <h2>なぜ在るか</h2>
 * <p>2026-09-17〜18、受付の写しが顧客へ渡る経路が CHECK 制約で毎回落ち、本番に
 * 19 件が宙に浮いたまま残った（V106 で修正）。直っても積み残しを拾う道が無かった。</p>
 *
 * <h2>🔴 拾えない物も出す</h2>
 * <p>一覧から黙って消すと「19 件あるはずなのに 6 件しか出ない」になり、残りが
 * 消えたのか対象外なのか誰にも判らない。チェックが押せないだけで、行は出したまま。</p>
 *
 * <h2>🔴 判断はここに書かない</h2>
 * <p>「拾えるか」「押し切れるか」は後端が決めて行に載せてくる（`canHandOver` /
 * `canForce`）。画面が理由コードを解釈し始めると、後端と食い違った日に
 * 片方だけ直る（記憶: `fix-the-shape-not-the-callsite`）。</p>
 */
export default function StrandedIntakePanel() {
  const { t } = useI18n();
  const [rows, setRows] = useState<StrandedIntake[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [selected, setSelected] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [forcing, setForcing] = useState<StrandedIntake | null>(null);
  const [reason, setReason] = useState('');
  const [results, setResults] = useState<Record<number, string>>({});

  const load = useCallback(async () => {
    try {
      const { data: list } = await idDocumentIntakeApi.listStranded();
      setRows(list);
      setSelected(defaultSelectedIds(list));
      setLoadFailed(false);
    } catch {
      // 読めないのを「滞留なし」と見せない（今の行は残す）
      setRows(prev => prev ?? []);
      setLoadFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handOver = useCallback(
    async (ids: number[], forceReason?: string) => {
      setBusy(true);
      try {
        const { data: outcomes } = await idDocumentIntakeApi.handOverStranded(ids, forceReason);
        // 行ごとの結果を残す —— まとめて「N 件成功」だけにしない
        setResults((prev) => {
          const next = { ...prev };
          for (const o of outcomes) next[o.intakeId] = t(outcomeKey(o) as TranslationKey);
          return next;
        });
        const tally = tallyOutcomes(outcomes);
        toast.success(
          t('counterDevice.stranded.result', {
            ok: String(tally.ok),
            forced: String(tally.forced),
            failed: String(tally.failed),
          }),
        );
        setForcing(null);
        setReason('');
        await load();
      } catch (e) {
        toast.error(getApiErrorMessage(e));
      } finally {
        setBusy(false);
      }
    },
    [load, t],
  );

  if (rows === null) return null;
  const counts = countStranded(rows);

  return (
    <Card data-testid="stranded-intake">
      <div className="space-y-3 p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="font-bold">{t('counterDevice.stranded.title')}</p>
          <Button variant="ghost" size="sm" onClick={() => void load()} disabled={busy}>
            {t('counterDevice.stranded.reload')}
          </Button>
        </div>
        <p className="text-3xs text-content-secondary">{t('counterDevice.stranded.lead')}</p>

        {counts.shared > 0 && (
          <Alert data-no-jump="initial" variant="warning" data-testid="stranded-shared-warn">
            {t('counterDevice.stranded.sharedWarn', { shared: String(counts.shared) })}
          </Alert>
        )}

        {counts.total === 0 && loadFailed ? (
          <LoadFailedPanel testId="stranded-load-failed" onRetry={() => { void load(); }} />
        ) : counts.total === 0 ? (
          <p data-testid="stranded-empty" className="text-content-secondary">
            {t('counterDevice.stranded.empty')}
          </p>
        ) : (
          <>
            <ul className="divide-y divide-line">
              {rows.map((row) => {
                const reasonKey = strandedReasonKey(row.reason);
                return (
                  <li
                    key={row.intakeId}
                    data-testid={`stranded-row-${row.intakeId}`}
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2"
                  >
                    <input
                      type="checkbox"
                      aria-label={String(row.intakeId)}
                      data-testid={`stranded-check-${row.intakeId}`}
                      className="h-5 w-5 shrink-0"
                      disabled={!row.canHandOver || row.sharedWithOtherCustomers || busy}
                      checked={selected.includes(row.intakeId)}
                      onChange={(e) =>
                        setSelected((prev) =>
                          e.target.checked
                            ? [...prev, row.intakeId]
                            : prev.filter((id) => id !== row.intakeId),
                        )
                      }
                    />
                    <span className="w-28 shrink-0 tabular-nums text-3xs text-content-tertiary max-sm:hidden">
                      {row.createdAt?.replace('T', ' ').slice(5, 16)}
                    </span>
                    <span className="w-14 shrink-0 font-bold tabular-nums">{row.plateNo}</span>
                    <span className="w-24 shrink-0 text-3xs text-content-secondary max-sm:hidden">
                      {row.docType}
                    </span>
                    <span className="min-w-0 flex-1 truncate">
                      {row.customerName ?? (
                        <span className="text-content-tertiary">
                          {t('counterDevice.stranded.noCustomerName')}
                        </span>
                      )}
                    </span>
                    {row.sharedWithOtherCustomers && (
                      <span
                        data-testid={`stranded-shared-${row.intakeId}`}
                        className="shrink-0 rounded px-2 py-0.5 text-3xs font-bold text-red-700 dark:text-red-300"
                      >
                        {t('counterDevice.stranded.sharedBadge')}
                      </span>
                    )}
                    {results[row.intakeId] ? (
                      <span
                        data-testid={`stranded-result-${row.intakeId}`}
                        className="shrink-0 text-3xs font-bold"
                      >
                        {results[row.intakeId]}
                      </span>
                    ) : row.canHandOver ? (
                      <span className="shrink-0 rounded px-2 py-0.5 text-3xs font-bold text-emerald-700 dark:text-emerald-300">
                        {t('counterDevice.stranded.pickable')}
                      </span>
                    ) : (
                      <span
                        data-testid={`stranded-reason-${row.intakeId}`}
                        className="shrink-0 rounded px-2 py-0.5 text-3xs text-content-tertiary"
                      >
                        {reasonKey ? t(reasonKey as TranslationKey) : row.reason}
                      </span>
                    )}
                    {row.canForce && !results[row.intakeId] && (
                      <Button
                        variant="secondary"
                        size="sm"
                        data-testid={`stranded-force-${row.intakeId}`}
                        disabled={busy}
                        onClick={() => {
                          setForcing(row);
                          setReason('');
                        }}
                      >
                        {t('counterDevice.stranded.force')}
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
              <span className="text-3xs text-content-secondary" data-testid="stranded-counts">
                {t('counterDevice.stranded.counts', {
                  pickable: String(counts.pickable),
                  total: String(counts.total),
                })}
                {counts.blocked + counts.forceable > 0 && (
                  <>
                    {'　'}
                    {t('counterDevice.stranded.blockedNote', {
                      blocked: String(counts.blocked + counts.forceable),
                    })}
                  </>
                )}
              </span>
              <Button
                data-testid="stranded-submit"
                disabled={!canSubmitHandOver(selected, busy)}
                onClick={() => void handOver(selected)}
              >
                {t('counterDevice.stranded.submit', { count: String(selected.length) })}
              </Button>
            </div>
          </>
        )}

        {forcing && (
          <Alert data-no-jump="toggle" variant="info" data-testid="stranded-force-form">
            <div className="space-y-2">
              <p className="font-bold">{t('counterDevice.stranded.forceTitle')}</p>
              <p className="text-3xs">{t('counterDevice.stranded.forceLead')}</p>
              <Input
                data-testid="stranded-force-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={t('counterDevice.stranded.forcePlaceholder')}
              />
              <p className="text-3xs text-content-tertiary">
                {t('counterDevice.stranded.forceHint', { min: String(FORCE_REASON_MIN_LENGTH) })}
              </p>
              <div className="flex gap-2">
                <Button
                  variant="danger"
                  data-testid="stranded-force-submit"
                  disabled={!canSubmitForce(reason, busy)}
                  onClick={() => void handOver([forcing.intakeId], reason)}
                >
                  {t('counterDevice.stranded.forceSubmit')}
                </Button>
                <Button variant="ghost" onClick={() => setForcing(null)} disabled={busy}>
                  {t('counterDevice.stranded.cancel')}
                </Button>
              </div>
            </div>
          </Alert>
        )}
      </div>
    </Card>
  );
}
