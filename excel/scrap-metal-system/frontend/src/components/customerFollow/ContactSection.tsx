import { useCallback, useEffect, useState, type RefObject } from 'react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '../../api/client';
import { retentionApi, type RetentionContact } from '../../api/retention';
import { useI18n } from '../../i18n/useI18n';
import { Button, Skeleton } from '../ui';
import Segmented from '../ui/Segmented';
import LoadFailedPanel from '../ui/LoadFailedPanel';
import {
  CONTACT_CHANNELS, CONTACT_RESULTS, channelLabelKey, contactFormError, resultLabelKey, shortDateTime,
  type ContactFormChannel, type ContactFormResult,
} from '../../utils/customerFollow';

/** 連絡の記録（D 稿 ③ 抽屉の下半分）: これまでの記録と、新しく 1 件記録する欄 */
export default function ContactSection({ customerId, noteRef, onChanged }: {
  customerId: number;
  noteRef?: RefObject<HTMLInputElement | null>;
  onChanged: () => void;
}) {
  const { t } = useI18n();
  const [rows, setRows] = useState<RetentionContact[]>([]);
  const [loadState, setLoadState] = useState<'loading' | 'ok' | 'failed'>('loading');
  const [channel, setChannel] = useState<ContactFormChannel>('PHONE');
  const [result, setResult] = useState<ContactFormResult | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** silent＝記録した後の読み直し。骨組みへ差し替えると下の欄が跳ねるので（111）中身だけ替える */
  const load = useCallback(async (silent = false) => {
    if (!silent) setLoadState('loading');
    try {
      const r = await retentionApi.contactsOf(customerId);
      setRows(r.data ?? []);
      setLoadState('ok');
    } catch {
      setLoadState('failed');
    }
  }, [customerId]);
  useEffect(() => { void load(); }, [load]);

  const channelText = (code: string) => { const k = channelLabelKey(code); return k ? t(k) : code; };
  const resultText = (code: string) => { const k = resultLabelKey(code); return k ? t(k) : code; };

  const submit = async () => {
    const err = contactFormError({ channel, result, note });
    if (err) { setError(t(`customerFollow.contact.error.${err}`)); return; }
    setBusy(true);
    setError(null);
    try {
      await retentionApi.addContact(customerId, { channel, result: result!, note: note.trim() || null });
      setNote('');
      setResult(null);
      await load(true);
      onChanged();
      toast.success(t('customerFollow.contact.saved'));
    } catch (e) {
      setError(getApiErrorMessage(e, t('customerFollow.saveFailed')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-3" data-testid="follow-contact">
      <div className="text-sm font-bold text-content">{t('customerFollow.contact.title')}</div>
      {loadState === 'loading' && <Skeleton className="h-16 rounded-xl" />}
      {loadState === 'failed' && <LoadFailedPanel onRetry={() => void load()} message={t('customerFollow.loadFailed')} testId="follow-contact-load-failed" />}
      {loadState === 'ok' && (
        <ul className="space-y-1 text-sm" data-testid="follow-contact-list">
          {rows.length === 0 && <li className="text-xs text-content-tertiary">{t('customerFollow.contact.empty')}</li>}
          {rows.map(c => (
            <li key={c.id} className="flex flex-wrap gap-x-2 border-b border-line py-1 text-content">
              <span className="tabular-nums text-content-secondary">{shortDateTime(c.contactedAt)}</span>
              <span>{channelText(c.channel)}</span>
              <span className="font-medium">{resultText(c.result)}</span>
              {c.note && <span className="min-w-0 break-all text-content-secondary">{c.note}</span>}
              <span className="ml-auto text-xs text-content-tertiary">{c.recordedBy ?? ''}</span>
            </li>
          ))}
        </ul>
      )}

      <div className="space-y-2 rounded-lg bg-surface-alt p-2" data-testid="follow-contact-form">
        <div className="text-xs font-bold text-content-secondary">{t('customerFollow.contact.new')}</div>
        <Segmented<ContactFormChannel>
          value={channel}
          ariaLabel={t('customerFollow.contact.channel')}
          testId="follow-contact-channel"
          touch
          options={CONTACT_CHANNELS.map(c => ({ value: c, label: t(`customerFollow.channel.${c}`) }))}
          onChange={setChannel}
        />
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('customerFollow.contact.result')}>
          {CONTACT_RESULTS.map(r => (
            <button key={r} type="button" aria-pressed={result === r} onClick={() => setResult(r)} data-testid={`follow-contact-result-${r}`}
              className={`rounded-full border px-3 py-1 text-xs max-md:min-h-touch ${result === r ? 'border-blue-600 bg-blue-600 text-white' : 'border-line text-content hover:bg-surface-hover'}`}>
              {t(`customerFollow.result.${r}`)}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <input ref={noteRef} value={note} maxLength={500} onChange={e => setNote(e.target.value)}
            placeholder={t('customerFollow.contact.notePlaceholder')} aria-label={t('customerFollow.contact.notePlaceholder')}
            data-testid="follow-contact-note"
            className="system-field min-w-0 flex-1 rounded-lg border border-line bg-surface-card px-2 py-1.5 text-sm text-content max-md:min-h-touch" />
          <Button size="sm" disabled={busy} onClick={() => void submit()} data-testid="follow-contact-submit">
            {t('customerFollow.contact.submit')}
          </Button>
        </div>
        <p className="h-4 truncate text-xs text-red-600" role={error ? 'alert' : undefined}>{error ?? ''}</p>
      </div>
    </section>
  );
}
