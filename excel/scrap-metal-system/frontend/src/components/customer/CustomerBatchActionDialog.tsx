import { useEffect, useState } from 'react';
import { customerApi, type CustomerBatchAction, type CustomerBatchResult } from '../../api/customers';
import { getApiErrorMessage } from '../../api/client';
import { Alert, Button, Modal, Skeleton } from '../ui';
import ReservedSlot from '../ui/ReservedSlot';
import { useI18n } from '../../i18n/useI18n';
import { deleteWarningKey, deleteWarningSummary, refusedReasonKey, splitBatchPreview } from '../../utils/customerBatchAction';

interface Props {
  action: CustomerBatchAction;
  ids: number[];
  /** 1 人だけの削除（行のごみ箱）なら名前を見出しに出す */
  singleName?: string;
  onClose: () => void;
  /** 実行が終わった（一部できなかった人がいても）。親は選択を外して一覧を読み直す */
  onDone: (result: CustomerBatchResult) => void;
  /** 削除の確認から「代わりに隠す」へ切り替える */
  onHideInstead?: (ids: number[]) => void;
}

/** 止められた人は最初の数人だけ名前を出し、残りは「ほか N 人」 */
const REFUSED_SHOWN = 8;

/**
 * 顧客の一括「隠す／戻す／削除」の確認（大王 2026-10-22 草稿 PLR5jVxotiCyX5h67S6X9N）。
 * 開くとまず下見（dryRun）を取り、できる人／できない人（理由つき）を分けて見せる。
 * 削除は「元に戻せない」の勾選が要り、既定の焦点は「キャンセル」。消せない人は「代わりに隠す」へ回せる。
 * 削除は止めない（大王 2026-11-02「你可以提醒，但是不能让我无法删除」）: 本人確認の記録・未結清・請求書は注意として並べるだけ。
 */
export default function CustomerBatchActionDialog({ action, ids, singleName, onClose, onDone, onHideInstead }: Props) {
  const { t, locale } = useI18n();
  const fmt = (n: number) => n.toLocaleString(locale);
  const [preview, setPreview] = useState<CustomerBatchResult | null>(null);
  /** 下見が取れなかった（骨架と入れ替わる） */
  const [loadError, setLoadError] = useState<string | null>(null);
  /** 実行が失敗した（先に空けた枠の中に出す・最高指示 111） */
  const [runError, setRunError] = useState<string | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    customerApi.batchAction(action, ids, true)
      .then(res => { if (alive) setPreview(res.data); })
      .catch(e => { if (alive) setLoadError(getApiErrorMessage(e)); });
    return () => { alive = false; };
  }, [action, ids]);

  const split = preview ? splitBatchPreview(preview) : null;
  const isDelete = action === 'DELETE';
  const count = split?.actionable.length ?? 0;
  const title = isDelete && singleName
    ? t('customerBatch.dialog.deleteSingleTitle', { name: singleName })
    : t(`customerBatch.dialog.title.${action}`, { count: fmt(ids.length) });

  const run = async () => {
    if (!split || count === 0) return;
    setBusy(true);
    setRunError(null);
    try {
      const res = await customerApi.batchAction(action, split.actionable.map(item => item.id), false);
      onDone(res.data);
    } catch (e) {
      setRunError(getApiErrorMessage(e));
      setBusy(false);
    }
  };

  const single = isDelete && singleName && split?.actionable[0];
  const warnings = isDelete && split ? deleteWarningSummary(split.actionable) : [];

  return (
    <Modal title={title} onClose={onClose} ariaLabel={title}>
      <div className="space-y-3 p-4 md:p-5" data-testid="customer-batch-dialog" data-action={action}>
        {!preview && !loadError && <Skeleton className="h-16" />}
        {loadError && <Alert variant="error" data-no-jump="replace">{loadError}</Alert>}
        {split && (
          <>
            <p className="text-sm text-content-secondary">{t(`customerBatch.dialog.body.${action}`)}</p>
            {single && (
              <p className="text-sm text-content-primary" data-testid="customer-batch-facts">
                {t('customerBatch.dialog.facts', {
                  slips: fmt(single.slips ?? 0), invoices: fmt(single.invoices ?? 0), images: fmt(single.idImages ?? 0),
                })}
              </p>
            )}
            <div className="flex flex-wrap gap-2 text-sm">
              <span className="rounded-lg bg-surface-hover px-2.5 py-1 font-bold text-content-primary" data-testid="customer-batch-can">
                {t(`customerBatch.dialog.can.${action}`, { count: fmt(count) })}
              </span>
              {split.refused.length > 0 && (
                <span className="rounded-lg accent-red-bg accent-red px-2.5 py-1 font-bold" data-testid="customer-batch-cannot">
                  {t('customerBatch.dialog.cannot', { count: fmt(split.refused.length) })}
                </span>
              )}
              {split.unchanged > 0 && (
                <span className="rounded-lg bg-surface-hover px-2.5 py-1 text-content-secondary">
                  {t('customerBatch.dialog.unchanged', { count: fmt(split.unchanged) })}
                </span>
              )}
            </div>
            {split.refused.length > 0 && (
              <ul className="max-h-48 space-y-1 overflow-y-auto rounded-lg border border-line px-3 py-2 text-sm" data-testid="customer-batch-refused">
                {split.refused.slice(0, REFUSED_SHOWN).map(item => (
                  <li key={item.id} className="flex flex-wrap gap-x-2">
                    <span className="font-medium text-content-primary">{item.name ?? `#${item.id}`}{item.plateNo ? ` (${item.plateNo})` : ''}</span>
                    <span className="text-content-secondary">{t(refusedReasonKey(item))}</span>
                  </li>
                ))}
                {split.refused.length > REFUSED_SHOWN && (
                  <li className="text-content-secondary">{t('customerBatch.dialog.more', { count: fmt(split.refused.length - REFUSED_SHOWN) })}</li>
                )}
              </ul>
            )}
            {warnings.length > 0 && (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-sm" data-testid="customer-batch-warnings" data-no-jump="initial">
                <p className="font-bold text-content-primary">{t('customerBatch.dialog.warnTitle')}</p>
                <ul className="mt-1 space-y-0.5">
                  {warnings.map(({ warning, count: n }) => (
                    <li key={warning} className="flex flex-wrap gap-x-2">
                      {!single && <span className="font-medium text-content-primary">{t('customerBatch.dialog.warnCount', { count: fmt(n) })}</span>}
                      <span className="text-content-secondary">{t(deleteWarningKey(warning))}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {isDelete && count > 0 && (
              <>
                <Alert variant="warning">{t('customerBatch.dialog.irreversible')}</Alert>
                <label className="flex min-h-touch items-center gap-2 text-sm font-medium text-content-primary">
                  <input type="checkbox" checked={acknowledged} onChange={e => setAcknowledged(e.target.checked)}
                    data-testid="customer-batch-ack" className="h-5 w-5" />
                  {t('customerBatch.dialog.ack')}
                </label>
              </>
            )}
            {count === 0 && (
              <Alert variant="info" data-no-jump="initial">{t(`customerBatch.dialog.none.${action}`)}</Alert>
            )}
            {count > 0 && (
              <ReservedSlot heightClass="h-12" testId="customer-batch-run-error-slot">
                {runError && <Alert variant="error" data-no-jump="reserved">{runError}</Alert>}
              </ReservedSlot>
            )}
          </>
        )}
        <div className="flex flex-wrap justify-end gap-2 pt-1">
          {/* 既定の焦点は「キャンセル」（Enter の誤打で消さない） */}
          <Button variant="secondary" autoFocus onClick={onClose} disabled={busy} data-testid="customer-batch-cancel">
            {count === 0 && split ? t('customerBatch.dialog.close') : t('customerBatch.dialog.cancel')}
          </Button>
          {isDelete && onHideInstead && split && split.hideInstead.length > 0 && (
            <Button variant="secondary" onClick={() => onHideInstead(split.hideInstead)} disabled={busy} data-testid="customer-batch-hide-instead">
              {t('customerBatch.dialog.hideInstead', { count: fmt(split.hideInstead.length) })}
            </Button>
          )}
          {split && count > 0 && (
            <Button
              variant={isDelete ? 'danger' : 'primary'}
              onClick={run}
              disabled={busy || (isDelete && !acknowledged)}
              data-testid="customer-batch-confirm"
            >
              {t(`customerBatch.dialog.confirm.${action}`, { count: fmt(count) })}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}

