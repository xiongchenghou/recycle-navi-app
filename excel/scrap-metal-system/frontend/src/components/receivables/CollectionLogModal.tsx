import { useState } from 'react';
import { toast } from 'sonner';
import { Button, Modal } from '../ui';
import { getApiErrorMessage } from '../../api/client';
import { paymentApi } from '../../api/payments';
import { COLLECTION_METHOD_LABELS } from '../../utils/receivables';
import { useI18n } from '../../i18n/useI18n';
import DateField from '../ui/DateField';
import SelectField from '../ui/SelectField';

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * 督促の記録（電話した・メールした・訪ねた…）。
 * 次回対応日を入れておくと、期日が来た買主行に「要フォロー」が点く —
 * 「いつ催收すべきか」を画面が覚えておく仕組みの入口。
 */
export default function CollectionLogModal({
  customerId,
  customerName,
  onClose,
  onSaved,
}: {
  customerId: number;
  customerName: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useI18n();
  const [actionDate, setActionDate] = useState(todayIso());
  const [method, setMethod] = useState('PHONE');
  const [content, setContent] = useState('');
  const [response, setResponse] = useState('');
  const [nextDate, setNextDate] = useState('');
  const [nextDateError, setNextDateError] = useState('');
  const [dateError, setDateError] = useState('');
  const [saving, setSaving] = useState(false);
  const methodLabels: Record<string, string> = {
    PHONE: t('receivables.collection.phone'),
    EMAIL: t('receivables.collection.email'),
    VISIT: t('receivables.collection.visit'),
    LETTER: t('receivables.collection.letter'),
    OTHER: t('receivables.collection.other'),
  };

  const submit = async () => {
    setSaving(true);
    try {
      await paymentApi.addCollectionLog({
        customerId,
        actionDate,
        method,
        content: content.trim() || null,
        response: response.trim() || null,
        nextAction: nextDate || null,
      });
      toast.success(t('receivables.collection.saved'));
      onSaved();
      onClose();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('receivables.collection.saveFailed')));
    } finally {
      setSaving(false);
    }
  };

  const inputCls =
    'w-full border border-line rounded-lg px-3 py-2.5 text-sm bg-surface-input text-content min-h-[44px]';

  return (
    <Modal title={t('receivables.collection.modalTitle', { name: customerName })} onClose={onClose} mobileFull>
      <div className="p-6 space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="cl-date" className="system-label block text-xs font-semibold text-content-secondary mb-1">
              {t('receivables.collection.actionDate')}
            </label>
            <DateField id="cl-date" size="l" full value={actionDate} onChange={setActionDate} onErrorChange={setDateError} />
          </div>
          <div>
            <label htmlFor="cl-method" className="system-label block text-xs font-semibold text-content-secondary mb-1">
              {t('receivables.common.method')}
            </label>
            <SelectField
              id="cl-method"
              value={method}
              onChange={(e) => setMethod(e.target.value)}
              className={`system-field ${inputCls}`}
            >
              {Object.keys(COLLECTION_METHOD_LABELS).map((v) => (
                <option key={v} value={v}>{methodLabels[v] ?? v}</option>
              ))}
            </SelectField>
          </div>
        </div>
        <div>
          <label htmlFor="cl-content" className="system-label block text-xs font-semibold text-content-secondary mb-1">
            {t('receivables.collection.content')}
          </label>
          <textarea
            id="cl-content"
            value={content}
            onChange={(e) => setContent(e.target.value)}
            rows={2}
            className="system-field w-full border border-line rounded-lg px-3 py-2.5 text-sm bg-surface-input text-content"
            placeholder={t('receivables.collection.contentPlaceholder')}
          />
        </div>
        <div>
          <label htmlFor="cl-response" className="system-label block text-xs font-semibold text-content-secondary mb-1">
            {t('receivables.collection.response')}
          </label>
          <textarea
            id="cl-response"
            value={response}
            onChange={(e) => setResponse(e.target.value)}
            rows={2}
            className="system-field w-full border border-line rounded-lg px-3 py-2.5 text-sm bg-surface-input text-content"
            placeholder={t('receivables.collection.responsePlaceholder')}
          />
        </div>
        <div>
          <label htmlFor="cl-next" className="system-label block text-xs font-semibold text-content-secondary mb-1">
            {t('receivables.collection.nextDate')}
          </label>
          <DateField id="cl-next" size="l" full value={nextDate} onChange={setNextDate} onErrorChange={setNextDateError} />
          <p className="system-note mt-1 text-[11px] leading-snug text-content-tertiary">
            {t('receivables.collection.nextHint')}
          </p>
        </div>
      </div>
      <div className="px-6 py-4 border-t border-line flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose} disabled={saving} className="text-sm">
          {t('receivables.common.cancel')}
        </Button>
        <Button variant="primary" onClick={submit} disabled={saving || !!dateError || !!nextDateError} className="text-sm">
          {saving ? t('receivables.collection.saving') : t('receivables.collection.submit')}
        </Button>
      </div>
    </Modal>
  );
}
