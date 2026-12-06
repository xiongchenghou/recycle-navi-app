import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '../../api/client';
import { retentionApi, type RetentionCustomerQuote, type RetentionCustomerStatus } from '../../api/retention';
import { useI18n } from '../../i18n/useI18n';
import { Button, Skeleton } from '../ui';
import Switch from '../ui/Switch';
import DateField from '../ui/DateField';
import SelectField from '../ui/SelectField';
import LoadFailedPanel from '../ui/LoadFailedPanel';
import { formatYen } from '../../utils/money';
import { toHalfWidthNum } from '../../utils/toHalfWidth';
import {
  addDays, competitorName, gapText, quoteDateBounds, quoteFormError, shortDate, toggleFocus,
} from '../../utils/customerFollow';

/**
 * 「敏感なお客様」の札と、お客様から聞いた店頭価格（D 稿 ①）。
 * 🔴 単価は動かさない。ここで入れる値段は比べるためだけ（後端が当社のその日の値段と並べる）。
 */
export default function RetentionWatchCard({ customerId, competitorCode, today, focusOptions, onChanged }: {
  customerId: number;
  competitorCode: string;
  today: string;
  focusOptions: Array<{ id: number; name: string }>;
  onChanged: () => void;
}) {
  const { t } = useI18n();
  const [status, setStatus] = useState<RetentionCustomerStatus | null>(null);
  const [quotes, setQuotes] = useState<RetentionCustomerQuote[]>([]);
  const [loadState, setLoadState] = useState<'loading' | 'ok' | 'failed'>('loading');
  const [focus, setFocus] = useState<number[]>([]);
  const [label, setLabel] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [qProduct, setQProduct] = useState<number | null>(null);
  const [qPrice, setQPrice] = useState('');
  const [qDate, setQDate] = useState(today);
  const [qBusy, setQBusy] = useState(false);
  const [qError, setQError] = useState<string | null>(null);
  /** 日付欄の字が読めない間は記録させない（DateField の誤りを受ける・dateFieldSaveGate） */
  const [qDateError, setQDateError] = useState('');

  /** silent＝保存後の読み直し。骨組みに差し替えると札の下が一瞬縮んで動くので（111）、表示はそのまま中身だけ替える */
  const load = useCallback(async (silent = false) => {
    if (!silent) setLoadState('loading');
    try {
      const [s, q] = await Promise.all([retentionApi.customer(customerId), retentionApi.quotesOf(customerId)]);
      setStatus(s.data);
      setQuotes(q.data ?? []);
      setFocus(s.data.focusProductIds ?? []);
      setLabel(s.data.competitorLabel ?? '');
      setNote(s.data.note ?? '');
      setLoadState('ok');
    } catch {
      setLoadState('failed');
    }
  }, [customerId]);
  useEffect(() => { void load(); }, [load]);
  const reload = useCallback(() => load(true), [load]);

  const watched = status?.watched === true;
  const dirty = watched && status != null && (
    label !== (status.competitorLabel ?? '') || note !== (status.note ?? '')
    || [...focus].sort().join(',') !== [...(status.focusProductIds ?? [])].sort().join(','));

  const save = async () => {
    setBusy(true);
    setSaveError(null);
    try {
      await retentionApi.mark(customerId, { competitorLabel: label.trim() || null, focusProductIds: focus, note: note.trim() || null });
      await reload();
      onChanged();
      toast.success(t('customerFollow.watch.saved'));
    } catch (e) {
      setSaveError(getApiErrorMessage(e, t('customerFollow.saveFailed')));
    } finally {
      setBusy(false);
    }
  };
  const unmark = async () => {
    setBusy(true);
    setSaveError(null);
    try {
      await retentionApi.unmark(customerId);
      await reload();
      onChanged();
      toast.success(t('customerFollow.watch.removed'));
    } catch (e) {
      setSaveError(getApiErrorMessage(e, t('customerFollow.saveFailed')));
    } finally {
      setBusy(false);
    }
  };

  const bounds = quoteDateBounds(today);
  const addQuote = async () => {
    if (qDateError) { setQError(qDateError); return; }
    const err = quoteFormError({ productId: qProduct, price: qPrice, quotedOn: qDate }, today);
    if (err) { setQError(t(`customerFollow.quote.error.${err}`)); return; }
    setQBusy(true);
    setQError(null);
    try {
      await retentionApi.addQuote({
        competitorCode, productId: qProduct!, pricePerKg: Number(qPrice.trim()), quotedOn: qDate, customerId,
      });
      setQPrice('');
      const q = await retentionApi.quotesOf(customerId);
      setQuotes(q.data ?? []);
      onChanged();
      toast.success(t('customerFollow.quote.saved'));
    } catch (e) {
      setQError(getApiErrorMessage(e, t('customerFollow.saveFailed')));
    } finally {
      setQBusy(false);
    }
  };
  const voidQuote = async (id: number) => {
    try {
      await retentionApi.voidQuote(id);
      setQuotes(prev => prev.filter(q => q.id !== id));
      onChanged();
    } catch (e) {
      toast.error(getApiErrorMessage(e, t('customerFollow.saveFailed')));
    }
  };

  if (loadState === 'loading') return <Skeleton className="h-48 rounded-xl" />;
  if (loadState === 'failed') return <LoadFailedPanel onRetry={() => void load()} message={t('customerFollow.loadFailed')} testId="follow-watch-load-failed" />;

  const shop = competitorName(competitorCode);
  return (
    <section className="space-y-3 rounded-xl border border-line bg-surface-card p-3" data-testid="follow-watch-card">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-sm font-bold text-content">{t('customerFollow.watch.title')}</div>
          <div className="truncate text-xs text-content-tertiary">
            {watched
              ? t('customerFollow.watch.markedBy', { at: (status?.markedAt ?? '').slice(0, 10), by: status?.markedBy ?? '' })
              : t('customerFollow.watch.off')}
          </div>
        </div>
        <Switch checked={watched} disabled={busy} ariaLabel={t('customerFollow.watch.title')} testId="follow-watch-switch"
          onChange={on => { void (on ? save() : unmark()); }} />
      </div>

      <div>
        <div className="mb-1 text-xs text-content-secondary">{t('customerFollow.watch.focus')}</div>
        <div className="flex flex-wrap gap-1.5">
          {focusOptions.length === 0 && <span className="text-xs text-content-tertiary">—</span>}
          {focusOptions.map(p => {
            const on = focus.includes(p.id);
            return (
              <button key={p.id} type="button" aria-pressed={on} disabled={busy} onClick={() => setFocus(f => toggleFocus(f, p.id))}
                data-testid={`follow-focus-${p.id}`}
                className={`rounded-full border px-3 py-1 text-xs max-md:min-h-touch ${on ? 'border-blue-600 bg-blue-600 text-white' : 'border-line text-content hover:bg-surface-hover'}`}>
                {p.name}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
        <label className="text-xs text-content-secondary">
          {t('customerFollow.watch.competitorLabel')}
          <input value={label} disabled={busy} maxLength={60} onChange={e => setLabel(e.target.value)} placeholder={shop}
            data-testid="follow-watch-label"
            className="system-field mt-1 w-full rounded-lg border border-line bg-surface-card px-2 py-1.5 text-sm text-content max-md:min-h-touch" />
        </label>
        <label className="text-xs text-content-secondary">
          {t('customerFollow.watch.note')}
          <input value={note} disabled={busy} maxLength={500} onChange={e => setNote(e.target.value)}
            data-testid="follow-watch-note"
            className="system-field mt-1 w-full rounded-lg border border-line bg-surface-card px-2 py-1.5 text-sm text-content max-md:min-h-touch" />
        </label>
      </div>

      {/* 釦の区は常に同じ 2 つの席（出たり消えたりで他を押さない・111）。札が無い間は押せないだけ */}
      <div className="flex items-center gap-2">
        <Button size="sm" disabled={!dirty || busy} onClick={() => void save()} data-testid="follow-watch-save">
          {t('customerFollow.watch.save')}
        </Button>
        <Button size="sm" variant="secondary" disabled={!watched || busy} onClick={() => void unmark()} data-testid="follow-watch-unmark">
          {t('customerFollow.watch.unmark')}
        </Button>
        <p className="h-5 min-w-0 flex-1 truncate text-xs text-red-600" role={saveError ? 'alert' : undefined}>{saveError ?? ''}</p>
      </div>

      <div className="border-t border-line pt-3">
        <div className="mb-2 text-sm font-bold text-content">{t('customerFollow.quote.title')}</div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs" data-testid="follow-quote-table">
            <thead className="text-content-tertiary">
              <tr>
                <th className="py-1 text-left font-normal">{t('customerFollow.quote.col.day')}</th>
                <th className="py-1 text-left font-normal">{t('customerFollow.quote.col.product')}</th>
                <th className="py-1 text-left font-normal">{t('customerFollow.quote.col.shop')}</th>
                <th className="py-1 text-right font-normal">{t('customerFollow.quote.col.theirs')}</th>
                <th className="py-1 text-right font-normal">{t('customerFollow.quote.col.ours')}</th>
                <th className="py-1 text-right font-normal">{t('customerFollow.quote.col.gap')}</th>
                <th className="py-1 pl-3 text-left font-normal">{t('customerFollow.quote.col.by')}</th>
                <th className="py-1" aria-label={t('customerFollow.quote.void')} />
              </tr>
            </thead>
            <tbody className="text-content">
              {quotes.length === 0 && (
                <tr><td colSpan={8} className="py-2 text-content-tertiary">{t('customerFollow.quote.empty')}</td></tr>
              )}
              {quotes.map(q => {
                const g = gapText(q.gap);
                return (
                  <tr key={q.id} className="border-t border-line" data-testid={`follow-quote-${q.id}`}>
                    <td className="py-1">{shortDate(q.quotedOn)}</td>
                    <td className="py-1">{q.productName ?? '—'}</td>
                    <td className="py-1">{competitorName(q.competitorCode)}</td>
                    <td className="py-1 text-right tabular-nums">{formatYen(q.pricePerKg)}</td>
                    <td className="py-1 text-right tabular-nums">{q.ourPrice == null ? '—' : formatYen(q.ourPrice)}</td>
                    <td className="py-1 text-right tabular-nums">{g.kind === 'cheaper' ? g.text : t('customerFollow.gap.notCheaper')}</td>
                    <td className="max-w-[6rem] truncate py-1 pl-3" title={q.recordedBy ?? ''}>{q.recordedBy ?? ''}</td>
                    <td className="py-1 text-right">
                      <button type="button" onClick={() => void voidQuote(q.id)} data-testid={`follow-quote-void-${q.id}`}
                        aria-label={t('customerFollow.quote.void')}
                        className="rounded px-1.5 text-content-tertiary hover:bg-surface-hover hover:text-red-600 max-md:min-h-touch max-md:min-w-touch">✕</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="mt-3 space-y-2 rounded-lg bg-surface-alt p-2" data-testid="follow-quote-form">
          <div className="flex flex-wrap items-center gap-1.5">
            <button type="button" onClick={() => setQDate(today)} aria-pressed={qDate === today} data-testid="follow-quote-today"
              className={`rounded-full border px-2.5 py-1 text-xs max-md:min-h-touch ${qDate === today ? 'border-blue-600 bg-blue-600 text-white' : 'border-line text-content'}`}>
              {t('customerFollow.quote.today')}
            </button>
            <button type="button" onClick={() => setQDate(addDays(today, -1))} aria-pressed={qDate === addDays(today, -1)} data-testid="follow-quote-yesterday"
              className={`rounded-full border px-2.5 py-1 text-xs max-md:min-h-touch ${qDate === addDays(today, -1) ? 'border-blue-600 bg-blue-600 text-white' : 'border-line text-content'}`}>
              {t('customerFollow.quote.yesterday')}
            </button>
            <DateField value={qDate} onChange={setQDate} min={bounds.min} max={bounds.max} onErrorChange={setQDateError} size="s" ariaLabel={t('customerFollow.quote.col.day')} testId="follow-quote-date" />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-36">
              <SelectField value={qProduct ?? ''} onChange={e => setQProduct(e.target.value ? Number(e.target.value) : null)}
                placeholder={t('customerFollow.quote.pickProduct')} aria-label={t('customerFollow.quote.col.product')} data-testid="follow-quote-product">
                {focusOptions.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </SelectField>
            </div>
            <span className="text-xs text-content-secondary">{shop}</span>
            <input inputMode="decimal" value={qPrice} onChange={e => setQPrice(toHalfWidthNum(e.target.value))}
              placeholder="¥/kg" aria-label={t('customerFollow.quote.col.theirs')} data-testid="follow-quote-price"
              className="system-field w-24 rounded-lg border border-line bg-surface-card px-2 py-1.5 text-right text-sm text-content max-md:min-h-touch" />
            <Button size="sm" disabled={qBusy} onClick={() => void addQuote()} data-testid="follow-quote-add">
              {t('customerFollow.quote.add')}
            </Button>
          </div>
          <p className="h-4 truncate text-xs text-red-600" role={qError ? 'alert' : undefined}>{qError ?? ''}</p>
        </div>
      </div>
    </section>
  );
}
