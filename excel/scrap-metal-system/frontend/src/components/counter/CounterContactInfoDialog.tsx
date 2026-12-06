import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button, Modal } from '../ui';
import { useI18n } from '../../i18n/useI18n';
import { getApiErrorMessage } from '../../api/client';
import { getCounterContactInfo, postCounterContactCorrection, type CounterContactView } from '../../api/counter';
import { buildContactCorrection, contactProblem, initialContactForm, type ContactForm } from '../../utils/counterContactInfo';

/**
 * 受付の「客户资料」弹窗（大王 2026-10-08 晩・⑦）。扫描・申告された氏名・住所・電話を操作員が確かめて直す。
 *
 * <p>🔴 <b>押した「保存」だけ</b>が顧客档案（主档）を書く。客が署名した申告は書き換わらず、直した値は受付の訂正層に
 * 載って OCR 画面にも反映される。法定台帳は署名時の値のまま。</p>
 */
export default function CounterContactInfoDialog({ sessionId, onSaved, onClose }: {
  sessionId: string;
  onSaved: (customer: { name?: string; address?: string; phone?: string }) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [view, setView] = useState<CounterContactView | null>(null);
  const [form, setForm] = useState<ContactForm>({ name: '', address: '', phone: '' });
  const [busy, setBusy] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    getCounterContactInfo(sessionId)
      .then((v) => { if (alive) { setView(v); setForm(initialContactForm(v)); } })
      .catch(() => { if (alive) setLoadFailed(true); });
    return () => { alive = false; };
  }, [sessionId]);

  const problem = contactProblem(form);
  const body = view ? buildContactCorrection(view, form) : null;
  const canSave = view != null && !busy && problem == null && body != null && view.customerId != null;

  const save = async () => {
    if (!canSave || body == null) return;
    setBusy(true);
    try {
      const { customer } = await postCounterContactCorrection(sessionId, body);
      toast.success(t('counterContact.saved'));
      onSaved(customer);
    } catch (error) {
      toast.error(getApiErrorMessage(error, t('counterContact.saveFailed')));
    } finally {
      setBusy(false);
    }
  };

  const field = (k: keyof ContactForm, label: string, testId: string) => (
    <label className="block text-sm">
      <span className="font-bold text-content-secondary">{label}</span>
      <input className="mt-1 w-full rounded-lg border border-line bg-surface-input px-3 py-2" value={form[k]}
        onChange={(e) => setForm({ ...form, [k]: e.target.value })} data-testid={testId} inputMode={k === 'phone' ? 'tel' : undefined} />
      {/* 弹窗の初期値は「訂正層→客の申告→主档」。主档の今の値が入力と違うなら、保存で何が変わるかが見えるよう併記する */}
      {view != null && (view.master?.[k] ?? '').trim() !== form[k].trim() ? (
        <span className="mt-1 block text-xs text-content-secondary" data-testid={`${testId}-master`}>
          {t('counterContact.masterNow', { value: (view.master?.[k] ?? '').trim() || '—' })}
        </span>
      ) : null}
    </label>
  );

  return (
    <Modal title={t('counterContact.title')} onClose={onClose} maxWidth="max-w-lg" closeLabel={t('counterContact.close')}>
      <div className="space-y-3 px-5 pb-5 pt-3" data-testid="counter-contact-dialog">
        {loadFailed ? <p className="text-sm text-red-600" role="alert">{t('counterContact.loadFailed')}</p> : null}
        {view == null && !loadFailed ? <p className="text-sm text-content-secondary">{t('counterContact.loading')}</p> : null}
        {view != null && view.customerId == null ? <p className="text-sm text-amber-700" role="alert">{t('counterContact.noCustomer')}</p> : null}
        {view != null ? (
          <>
            {field('name', t('counterContact.name'), 'counter-contact-name')}
            {field('address', t('counterContact.address'), 'counter-contact-address')}
            {field('phone', t('counterContact.phone'), 'counter-contact-phone')}
            {problem != null ? <p className="text-sm text-red-600" role="alert">{t(`counterContact.problem.${problem}`)}</p> : null}
            <p className="rounded-md border-l-4 border-amber-500 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-900/20 dark:text-amber-200" data-testid="counter-contact-notice">
              {t('counterContact.notice')}
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={onClose}>{t('counterContact.close')}</Button>
              <Button onClick={() => { void save(); }} disabled={!canSave} data-testid="counter-contact-save">{t('counterContact.save')}</Button>
            </div>
          </>
        ) : null}
      </div>
    </Modal>
  );
}
