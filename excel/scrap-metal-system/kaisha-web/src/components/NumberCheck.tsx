import { useState, type FormEvent } from 'react';
import { lookupApi, lookupErrorFace, type LookupErrorKind } from '../api/lookup';
import { useI18n } from '../i18n/useI18n';
import {
  normalizeInvoiceRegistration,
  registrationStatusFace,
  validateInvoiceRegistration,
  type RegistrationFace,
} from '../lib/invoiceRegistration';
import VerdictBadge from './VerdictBadge';

/**
 * 手元に T 番号があるとき（名刺・前の請求書）にそれが生きているかを確かめる。
 * 名前で探せない個人事業主の唯一の経路でもある。名前を添えれば「別の会社の番号ではないか」も一緒に見る。
 */
export default function NumberCheck() {
  const { t } = useI18n();
  const [raw, setRaw] = useState('');
  const [expectedName, setExpectedName] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState<{ number: string; face: RegistrationFace } | null>(null);
  const [error, setError] = useState<LookupErrorKind | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const normalized = normalizeInvoiceRegistration(raw);
    if (normalized === '' || validateInvoiceRegistration(normalized) !== null) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setError(null);
    setBusy(true);
    try {
      const res = await lookupApi.getRegistrations([normalized]);
      const status = res.data.results.find((r) => r.registrationNumber === normalized) ?? res.data.results[0];
      setChecked({ number: normalized, face: registrationStatusFace(status, expectedName.trim() || undefined) });
    } catch (err) {
      setError(lookupErrorFace(err).kind);
      setChecked(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="rounded-xl border border-line bg-surface-card p-4 space-y-3" data-testid="number-check">
      <h2 className="font-bold text-content">{t('number.title')}</h2>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-1">
          <label htmlFor="number-check-input" className="block text-sm font-bold text-content-secondary">{t('number.label')}</label>
          <input
            id="number-check-input"
            value={raw}
            onChange={(e) => setRaw(e.target.value)}
            placeholder="T1234567890123"
            inputMode="text"
            spellCheck={false}
            className="w-full rounded-lg border border-line-strong bg-surface-card px-3 py-2.5 font-mono text-content"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="number-check-name" className="block text-sm font-bold text-content-secondary">{t('number.expectedName')}</label>
          <input
            id="number-check-name"
            value={expectedName}
            onChange={(e) => setExpectedName(e.target.value)}
            className="w-full rounded-lg border border-line-strong bg-surface-card px-3 py-2.5 text-content"
          />
        </div>
      </div>
      {invalid ? <p className="text-sm font-bold text-warn" role="alert">{t('number.invalid')}</p> : null}
      <p className="text-xs text-content-muted">{t('number.hint')}</p>
      <div className="flex justify-end">
        <button
          type="submit"
          disabled={busy}
          className="max-md:min-h-touch px-4 py-2 rounded-lg bg-accent text-accent-ink font-bold disabled:opacity-60"
        >
          {t('number.check')}
        </button>
      </div>
      {error ? <p className="text-sm text-content-secondary">{t(`error.${error}`)}</p> : null}
      {checked ? <VerdictBadge face={checked.face} registrationNumber={checked.number} /> : null}
    </form>
  );
}
