import { useState } from 'react';
import { toast } from 'sonner';
import ConfirmDialog from '../ConfirmDialog';
import { getApiErrorMessage } from '../../api/client';
import { purgeScreenRecordings, type ScreenStatus } from '../../api/counterScreen';
import { useI18n } from '../../i18n/useI18n';
import { formatGb } from '../../utils/counterScreenStatus';

/**
 * 「過去の録画を削除」（管理者だけ・後端も ADMIN で拦む）。
 * 二度確認し「元に戻せません」と言う。録っている端末の直近 3 分は残す
 * （全体スナップショットが 2 分ごとなので、それより短く切ると生中継が真っ白になる）。
 */
export default function CounterScreenPurgeButton({ onDone, className }: {
  onDone: (status: ScreenStatus) => void;
  className?: string;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setBusy(true);
    try {
      const res = await purgeScreenRecordings();
      toast.success(t('counterScreen.purge.done', { size: formatGb(res.deletedBytes) }));
      onDone(res.status);
      setOpen(false);
    } catch (error) {
      toast.error(getApiErrorMessage(error, t('counterScreen.purge.failed')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button type="button" data-testid="counter-screen-purge" className={className} onClick={() => setOpen(true)}>
        {t('counterScreen.purge.button')}
      </button>
      <ConfirmDialog
        open={open}
        busy={busy}
        variant="error"
        title={t('counterScreen.purge.title')}
        message={t('counterScreen.purge.message')}
        confirmText={t('counterScreen.purge.confirm')}
        onConfirm={() => { void run(); }}
        onCancel={() => setOpen(false)}
      />
    </>
  );
}
