import { useEffect, useRef, useState } from 'react';
import { cashApi } from '../../api/cashManagement';
import { getApiErrorMessage, isCashCommandOutcomeUncertain } from '../../api/client';
import { useI18n } from '../../i18n/useI18n';
import { daysInMonth } from '../../utils/settlementDay';
import { formatYen, parsePositiveYen } from '../../utils/money';
import { Button } from '../ui';
import { useCashCommandOutcomeGuard } from './useCashCommandOutcomeGuard';
import ReservedSlot from '../ui/ReservedSlot';
import DateField from '../ui/DateField';

interface Props {
  initialDate: string;
  operatorName: string | null;
  available: boolean;
  /** Refresh the existing petty-cash book without creating another deposit. */
  onRecorded: (recordedDate: string) => Promise<boolean>;
  /**
   * `bar`: 小口現金の底の入力条（V6）に置く横並びの形。<b>状態も送信も panel と同じ</b> —— 並べ方だけが違う。
   * 既定の `panel` は従来どおり（他の呼び出し元の見た目は変えない）。
   */
  variant?: 'panel' | 'bar';
  /** 「結果不明」または「記録後の確認待ち」の間 true。親が別の入力モードにいても見落とさないための知らせ */
  onPendingChange?: (pending: boolean) => void;
}

/** Uses the existing separate EXPENSE_FUND book. This legacy POST has no durable replay key. */
export default function PettyCashRefillForm({
  initialDate, operatorName, available, onRecorded, variant = 'panel', onPendingChange,
}: Props) {
  const { t } = useI18n();
  const [date, setDate] = useState(initialDate);
  const [dateTypoError, setDateTypoError] = useState('');
  const [amount, setAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ date: string; amount: number } | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const [refreshed, setRefreshed] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [dateError, setDateError] = useState(false);
  const [amountError, setAmountError] = useState(false);
  const sending = useRef(false);
  const dateTouched = useRef(false);
  const amountRef = useRef<HTMLInputElement>(null);
  useCashCommandOutcomeGuard(uncertain);
  const locked = busy || result !== null || uncertain || !available;
  const bar = variant === 'bar';
  // 印を出すのは「送信結果が不明」か「記録したが帳簿を読み直せていない」間だけ。
  // 成功して帳簿も更新済みなら、確認待ちではない（出し続けると、毎回の補充のあと印が残って本物の警告が埋もれる）
  const pending = uncertain || (result !== null && !refreshed);
  useEffect(() => { onPendingChange?.(pending); }, [pending, onPendingChange]);
  const knownOperator = operatorName != null && operatorName.trim() !== '';

  useEffect(() => {
    if (!dateTouched.current && !result && !uncertain) setDate(initialDate);
  }, [initialDate, result, uncertain]);

  const refreshBook = async () => {
    setBusy(true);
    setRefreshed(false);
    try {
      const ok = await onRecorded(result?.date ?? date);
      setRefreshed(ok);
      if (!ok) setError(t('pettyRefill.refreshFailed'));
      else setError(null);
      return ok;
    } catch {
      setError(t('pettyRefill.refreshFailed'));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    if (sending.current || locked || !knownOperator || dateTypoError) return;
    const [year, month, day] = date.split('-').map(Number);
    const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date) && year > 0 && day >= 1 && day <= daysInMonth(year, month);
    const value = parsePositiveYen(amount);
    const validAmount = value !== null;
    setDateError(!validDate);
    setAmountError(!validAmount);
    if (!validDate || !validAmount) {
      setError(t(!validDate ? 'pettyRefill.dateError' : 'pettyRefill.amountError'));
      if (validDate) amountRef.current?.focus();
      return;
    }
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      await cashApi.addDeposit({ date, amount: value, depositType: 'EXPENSE_FUND', operatorName, notes: notes.trim() });
      setResult({ date, amount: value });
      // A failed read after the successful POST must never make the POST available again.
      await refreshBook();
    } catch (failure) {
      if (isCashCommandOutcomeUncertain(failure)) {
        setUncertain(true);
        setError(t('pettyRefill.uncertain'));
      } else {
        setError(getApiErrorMessage(failure, t('pettyRefill.saveFailed')));
      }
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  const newRefill = () => {
    if (busy || !refreshed || (uncertain && !reviewed)) return;
    setResult(null);
    setUncertain(false);
    setReviewed(false);
    setRefreshed(false);
    setAmount('');
    setNotes('');
    setError(null);
    requestAnimationFrame(() => amountRef.current?.focus());
  };

  return (
    <section
      className={bar ? '' : 'system-panel bg-surface-card rounded-xl border border-line p-5'}
      aria-labelledby="petty-refill-title"
    >
      <h3 id="petty-refill-title" className={bar ? 'sr-only' : 'system-section-title'}>{t('pettyRefill.title')}</h3>
      <p className={bar ? 'mb-3 text-xs leading-relaxed text-content-secondary' : 'mt-2 text-sm leading-relaxed text-content-secondary'}>{t('pettyRefill.scope')}</p>
      <form
        className={bar ? 'flex flex-wrap items-end gap-3' : 'mt-4 grid gap-4'}
        noValidate
        onSubmit={event => { event.preventDefault(); void submit(); }}
      >
        <div className={bar ? 'w-44' : undefined}>
          <label htmlFor="petty-refill-date" className="system-label mb-1.5 block">{t('pettyRefill.date')}</label>
          <DateField id="petty-refill-date" size="l" full className="h-12" value={date} disabled={locked}
            invalid={dateError} ariaDescribedBy={dateError ? 'petty-refill-error' : undefined}
            onChange={value => { dateTouched.current = true; setDate(value); setDateError(false); }} onErrorChange={setDateTypoError} />
        </div>
        <div className={bar ? 'w-44' : undefined}>
          <label htmlFor="petty-refill-amount" className="system-label mb-1.5 block">{t('pettyRefill.amount')}</label>
          <input ref={amountRef} id="petty-refill-amount" inputMode="numeric" autoComplete="off" value={amount} disabled={locked}
            aria-invalid={amountError || undefined} aria-describedby={amountError ? 'petty-refill-error' : undefined}
            onChange={event => { setAmount(event.target.value); setAmountError(false); }}
            className="system-field min-h-12 w-full rounded-lg border px-3 py-2.5 text-right text-lg tabular-nums" />
        </div>
        <div className={bar ? 'min-w-[12rem] flex-1 basis-56' : undefined}>
          <label htmlFor="petty-refill-notes" className="system-label mb-1.5 block">{t('pettyRefill.notes')}</label>
          <input id="petty-refill-notes" value={notes} disabled={locked} onChange={event => setNotes(event.target.value)}
            className="system-field min-h-12 w-full rounded-lg border px-3 py-2.5 text-base" />
        </div>
        {!knownOperator && <p className={`text-sm text-content-secondary ${bar ? 'basis-full' : ''}`}>{t('pettyRefill.operatorMissing')}</p>}
        {!available && <p className={`text-sm text-content-secondary ${bar ? 'basis-full' : ''}`}>{t('pettyRefill.unavailable')}</p>}
        {/* 最高指示 111: 失敗・記録済み・要確認の一言は同じ予約枠に出す（出た瞬間に釦が押し下がらない） */}
        <ReservedSlot heightClass="h-14" className={bar ? 'basis-full' : undefined}>
        {error && <p id="petty-refill-error" data-no-jump="reserved" role="alert" className="text-sm leading-relaxed text-content">{error}</p>}
        {result && <p data-no-jump="reserved" role="status" className="text-base font-semibold text-content">{t('pettyRefill.recorded', { date: result.date, amount: formatYen(result.amount) })}</p>}
        {uncertain && <p className="text-sm leading-relaxed text-content-secondary">{t('pettyRefill.reviewHint', { date })}</p>}
        </ReservedSlot>
        {result || uncertain ? <>
          <Button variant="secondary" disabled={busy} onClick={() => { void refreshBook(); }}>{t('pettyRefill.refresh')}</Button>
          {uncertain && <label className="flex min-h-12 items-start gap-3 rounded-lg border border-line p-3 text-sm leading-relaxed">
            <input type="checkbox" className="mt-1 size-5 shrink-0" checked={reviewed} disabled={busy || !refreshed} onChange={event => setReviewed(event.target.checked)} />
            {t('pettyRefill.reviewed')}
          </label>}
          <Button variant="secondary" disabled={busy || !refreshed || (uncertain && !reviewed)} onClick={newRefill}>{t('pettyRefill.new')}</Button>
        </> : <Button type="submit" variant="secondary" className={bar ? 'min-h-12 min-w-40 px-6' : 'min-h-12 w-full'} disabled={busy || !!dateTypoError || !knownOperator || !available}>{t(busy ? 'pettyRefill.saving' : 'pettyRefill.submit')}</Button>}
      </form>
    </section>
  );
}
