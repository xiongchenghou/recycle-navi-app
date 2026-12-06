import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button, Modal } from '../ui';
import { useI18n } from '../../i18n/useI18n';
import { formatYen } from '../../utils/money';
import { getApiErrorMessage } from '../../api/client';
import { postVerbalConfirmation } from '../../api/counter';
import {
  COUNTER_GATE_EVENT,
  COUNTER_PUSH_DETAILS_EVENT,
  VERBAL_REASONS,
  verbalConfirmationProblem,
  type CounterGate,
  type CounterPushDetailsRequest,
  type VerbalReason,
} from '../../utils/counterDetailsGate';

/**
 * 🔴 門（お客様が確認した明細と伝票の金額が合わない）に止められたときの窓（草稿 J・大王 2026-09-27・0 の決定）。
 *
 * <p>画面に 1 つだけ置く（Layout）。印刷・出納帳へ記入・実行のどの入口で止められても HTTP の窓口が
 * {@link COUNTER_GATE_EVENT} を投げるので、入口ごとに書かなくてよい。出口は 2 つ:
 * 「明細を送る」（正路）と「口頭で確認しました…」（例外・理由必須・記録が残る）。記録した後は
 * <b>自動で印刷し直さない</b>（紙が 2 枚出るのを避ける）—— もう一度押してもらう。</p>
 */
export default function CounterDetailsGateDialog() {
  const { t } = useI18n();
  const [gate, setGate] = useState<CounterGate | null>(null);
  const [verbal, setVerbal] = useState(false);
  const [reason, setReason] = useState<VerbalReason | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onGate = (e: Event) => {
      const detail = (e as CustomEvent<CounterGate>).detail;
      if (!detail) return;
      setGate(detail);
      setVerbal(false);
      setReason(null);
      setNote('');
    };
    window.addEventListener(COUNTER_GATE_EVENT, onGate);
    return () => window.removeEventListener(COUNTER_GATE_EVENT, onGate);
  }, []);

  if (!gate) return null;
  const close = () => setGate(null);

  const pushDetails = () => {
    const request: CounterPushDetailsRequest = { slipId: gate.slipId, handled: false };
    window.dispatchEvent(new CustomEvent(COUNTER_PUSH_DETAILS_EVENT, { detail: request }));
    if (!request.handled) toast.info(t('counterGate.pushFromSlipPage'));
    close();
  };

  const problem = verbalConfirmationProblem(reason, note);
  const record = async () => {
    if (problem || !reason) return;
    setBusy(true);
    try {
      await postVerbalConfirmation(gate.slipId, reason, note.trim());
      toast.success(t('counterGate.recorded'));
      close();
    } catch (e) {
      toast.error(getApiErrorMessage(e, t('counterGate.recordFailed')));
    } finally {
      setBusy(false);
    }
  };

  const amounts = (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 tabular-nums" data-testid="counter-gate-amounts">
      {gate.confirmedTotal != null && (
        <>
          <dt className="text-content-secondary">{t('counterGate.confirmedAmount')}</dt>
          <dd className="text-right font-bold">{formatYen(gate.confirmedTotal)}</dd>
        </>
      )}
      {gate.slipTotal != null && (
        <>
          <dt className="text-content-secondary">{verbal ? t('counterGate.recordAmount') : t('counterGate.slipAmount')}</dt>
          <dd className="text-right font-bold">{formatYen(gate.slipTotal)}</dd>
        </>
      )}
    </dl>
  );

  return (
    <Modal
      title={verbal ? t('counterGate.verbalTitle') : t('counterGate.title')}
      onClose={close}
      maxWidth="max-w-lg"
      closeLabel={t('counterGate.close')}
    >
      {!verbal ? (
        <div className="space-y-3 p-4" data-testid="counter-gate">
          <p className="rounded-md border-l-4 border-amber-500 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-900/20 dark:text-amber-200">
            {gate.message}
          </p>
          {amounts}
          <p className="text-sm">{t('counterGate.usualWay')}</p>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              className="mr-auto min-h-10 max-md:min-h-touch px-2 text-sm font-semibold text-blue-700 underline dark:text-blue-300"
              onClick={() => setVerbal(true)}
              data-testid="counter-gate-verbal"
            >
              {t('counterGate.verbal')}
            </button>
            <Button variant="secondary" onClick={close}>{t('counterGate.close')}</Button>
            <Button onClick={pushDetails} data-testid="counter-gate-push">{t('counterGate.push')}</Button>
          </div>
        </div>
      ) : (
        <div className="space-y-3 p-4" data-testid="counter-gate-verbal-form">
          {amounts}
          <fieldset className="space-y-1">
            <legend className="text-sm font-bold text-content-secondary">{t('counterGate.reason')}</legend>
            {VERBAL_REASONS.map((r) => (
              <label key={r} className="flex min-h-10 max-md:min-h-touch cursor-pointer items-center gap-2 text-sm">
                <input type="radio" name="counter-gate-reason" checked={reason === r} onChange={() => setReason(r)} />
                {t(`counterGate.reason.${r}`)}
              </label>
            ))}
          </fieldset>
          <label className="block text-sm">
            <span className="font-bold text-content-secondary">{t('counterGate.note')}</span>
            <textarea
              className="mt-1 w-full rounded-lg border border-line bg-transparent p-2"
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t('counterGate.notePlaceholder')}
              data-testid="counter-gate-note"
            />
          </label>
          {problem === 'noteRequired' || problem === 'noteTooLong' ? (
            <p className="text-sm text-red-600">{t(`counterGate.problem.${problem}`)}</p>
          ) : null}
          <p className="text-xs text-content-secondary">{t('counterGate.auditHint')}</p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={() => setVerbal(false)}>{t('counterGate.back')}</Button>
            <Button onClick={() => void record()} disabled={busy || problem != null} data-testid="counter-gate-record">
              {t('counterGate.record')}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
