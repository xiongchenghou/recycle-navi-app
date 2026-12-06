import { useState } from 'react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '../../api/client';
import { shipmentApi } from '../../api/shipments';
import { useI18n } from '../../i18n/useI18n';
import DateField from '../ui/DateField';

/**
 * 入金予定日の行内編集セル。
 *
 * 保存は PATCH 1本（期日以外に触らない）。「自動」は顧客の販売条件から
 * 計算し直す（NULL 保存ではない — 後端契約）。
 * 期日を変えると FIFO 消込の順番も変わるので、成功トーストでひとこと伝える。
 */
export default function DueDateEditor({
  shipmentId,
  value,
  onSaved,
}: {
  shipmentId: number;
  value: string | null;
  onSaved: () => void;
}) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value ?? '');
  const [dateError, setDateError] = useState('');
  const [saving, setSaving] = useState(false);

  const save = async (v: string | null) => {
    setSaving(true);
    try {
      await shipmentApi.patchDueDate(shipmentId, v);
      toast.success(v
        ? t('receivables.dueDate.saved', { date: v.replace(/-/g, '/') })
        : t('receivables.dueDate.autoSaved'));
      setEditing(false);
      onSaved();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('receivables.dueDate.failed')));
    } finally {
      setSaving(false);
    }
  };

  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => {
          setDraft(value ?? '');
          setEditing(true);
        }}
        className="system-action group inline-flex items-center gap-1 min-h-[32px] text-content hover:text-blue-600"
        title={t('receivables.dueDate.edit')}
      >
        <span className="system-number tabular-nums whitespace-nowrap">
          {value ? value.replace(/-/g, '/') : '—'}
        </span>
        {/* ホバーが無い端末でも編集できると分かるよう、薄く常時見せる */}
        <svg
          className="w-3.5 h-3.5 opacity-40 group-hover:opacity-100 shrink-0"
          fill="none"
          viewBox="0 0 24 24"
          strokeWidth={1.8}
          stroke="currentColor"
          aria-hidden
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L6.832 19.82a4.5 4.5 0 0 1-1.897 1.13l-2.685.8.8-2.685a4.5 4.5 0 0 1 1.13-1.897l12.682-12.68Z"
          />
        </svg>
      </button>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <DateField size="s" value={draft} onChange={setDraft} onErrorChange={setDateError} disabled={saving} ariaLabel={t('receivables.customer.dueDate')} />
      <button
        type="button"
        onClick={() => draft && save(draft)}
        disabled={saving || !draft || !!dateError}
        className="system-action text-xs font-semibold text-blue-600 hover:underline disabled:opacity-40"
      >
        {t('receivables.common.save')}
      </button>
      <button
        type="button"
        onClick={() => save(null)}
        disabled={saving}
        className="system-action text-xs text-content-secondary hover:underline"
        title={t('receivables.dueDate.autoHint')}
      >
        {t('receivables.dueDate.auto')}
      </button>
      <button
        type="button"
        onClick={() => setEditing(false)}
        disabled={saving}
        className="system-action text-xs text-content-tertiary hover:underline"
      >
        {t('receivables.common.cancel')}
      </button>
    </span>
  );
}
