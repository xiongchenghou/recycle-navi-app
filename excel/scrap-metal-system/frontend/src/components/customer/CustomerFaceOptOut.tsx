import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '../../api/client';
import { counterFaceApi, type CounterFaceStatus } from '../../api/counterFace';
import { useI18n } from '../../i18n/useI18n';
import { faceOptOutLine } from '../../utils/counterFaceCheckView';
import { useConfirm } from '../../hooks/useConfirm';

/**
 * 顧客詳細の 1 行: 受付の顔照合を止める／再開する（お客様の申し出）。止めると顔はすぐ消える。
 * 高さは読み込み前から同じ 1 行を取る（裁定 111）。読めなければ灰色の一言だけ（操作を塞がない）。
 */
export default function CustomerFaceOptOut({ customerId }: { customerId: number }) {
  const { t } = useI18n();
  const { ask, dialog } = useConfirm();
  const [s, setS] = useState<CounterFaceStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    counterFaceApi.status(customerId).then(({ data }) => { if (alive) setS(data); }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [customerId]);
  const line = faceOptOutLine(s, failed);
  const run = async () => {
    if (!s || busy) return;
    if (!s.optedOut && !(await ask({ title: t('faceCheck.optOut.confirmTitle'), message: t('faceCheck.optOut.confirmBody'), confirmText: t('faceCheck.optOut.stop'), cancelText: t('ui.common.cancel'), variant: 'warning' }))) return;
    setBusy(true);
    try { setS((s.optedOut ? await counterFaceApi.optIn(customerId) : await counterFaceApi.optOut(customerId)).data); }
    catch (e) { toast.error(getApiErrorMessage(e, t('faceCheck.settings.saveError'))); }
    finally { setBusy(false); }
  };
  return (
    <div data-testid="customer-face-optout" className="mt-3 flex min-h-touch items-center justify-between gap-3 rounded-lg border border-line px-3 text-sm max-md:min-h-[4.5rem] max-md:py-2">
      <span className="min-w-0 text-content-secondary md:truncate max-md:line-clamp-2">
        {t('faceCheck.optOut.label')}{t('common.colon')}
        <span className="text-content">{t(line.textKey, { at: line.at })}</span>
      </span>
      {line.action && (
        <button type="button" disabled={busy} onClick={() => void run()} data-testid="customer-face-optout-action"
          className="shrink-0 rounded-md border border-line px-3 py-1 text-xs text-content hover:bg-surface-hover disabled:opacity-50 max-md:min-h-touch">
          {t(line.action === 'stop' ? 'faceCheck.optOut.stop' : 'faceCheck.optOut.resume')}</button>
      )}
      {dialog}
    </div>
  );
}
