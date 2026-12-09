import { useState } from 'react';
import { toast } from 'sonner';
import { demoApi, type DemoResetPreview } from '../../api/demo';
import { getApiErrorMessage } from '../../api/client';
import { useDemoMode } from '../../hooks/useDemoMode';
import { useAuthStore } from '../../stores/useAuthStore';
import { useI18n } from '../../i18n/useI18n';
import { canSeeDemoReset, demoResetLines } from '../../utils/demoMode';
import Modal from '../ui/Modal';
import Button from '../ui/Button';

/**
 * 「デモをリセット」（演示套件・D 稿 W7jy4cGxEdVVxrA6zcHrua ③）。デモ環境・管理者だけ（後端も ADMIN・デモ以外は 404）。
 * 押すと先に数を聞いて窓に並べ、「リセットする」で種まきの状態へ戻す。本番では何も描かない。
 */
export default function DemoResetPanel() {
  const demo = useDemoMode();
  const role = useAuthStore(s => s.role);
  const { t } = useI18n();
  const [preview, setPreview] = useState<DemoResetPreview | null>(null);
  const [busy, setBusy] = useState(false);
  if (!canSeeDemoReset(demo, role)) return null;

  const open = async () => {
    setBusy(true);
    try { setPreview(await demoApi.resetPreview()); }
    catch (e) { toast.error(getApiErrorMessage(e)); }
    finally { setBusy(false); }
  };
  const confirm = async () => {
    setBusy(true);
    try {
      await demoApi.reset();
      setPreview(null);
      toast.success(t('demo.reset.done'));
    } catch (e) { toast.error(getApiErrorMessage(e)); }
    finally { setBusy(false); }
  };

  return (
    <section className="mb-5 rounded-xl border border-[#ffd8a8] bg-[#fff4e5] p-4 dark:border-[#6b4a1c] dark:bg-[#3a2a12]" data-testid="demo-reset-panel">
      <p className="mb-3 text-sm text-content-secondary">{t('demo.reset.hint')}</p>
      <Button variant="secondary" onClick={() => { void open(); }} disabled={busy} data-testid="demo-reset-open">
        {busy && !preview ? t('demo.reset.loading') : t('demo.reset.button')}
      </Button>
      {preview && (
        <Modal title={t('demo.reset.title')} ariaLabel={t('demo.reset.title')} onClose={() => { if (!busy) setPreview(null); }}>
          <div className="px-5 pb-5">
          <ul className="mb-4 list-disc pl-5 text-sm text-content" data-testid="demo-reset-lines">
            {demoResetLines(preview).map(l => <li key={l.key}>{t(l.key, { count: l.count })}</li>)}
          </ul>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setPreview(null)} disabled={busy}>{t('demo.reset.cancel')}</Button>
            <Button variant="primary" onClick={() => { void confirm(); }} disabled={busy} data-testid="demo-reset-confirm">{t('demo.reset.confirm')}</Button>
          </div>
          </div>
        </Modal>
      )}
    </section>
  );
}
