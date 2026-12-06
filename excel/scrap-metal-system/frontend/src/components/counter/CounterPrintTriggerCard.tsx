import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Card } from '../ui';
import { useI18n } from '../../i18n/useI18n';
import { getApiErrorMessage } from '../../api/client';
import { getCounterPrintSettings, updateCounterPrintSettings, type CounterPrintSettings } from '../../api/counter';
import {
  COUNTER_PRINT_TRIGGERS, counterPrintTriggerHintKey, counterPrintTriggerLabelKey, counterPrintTriggerToSend,
  formatCounterPrintTriggerTime, type CounterPrintTrigger,
} from '../../utils/counterPrintTrigger';

/**
 * 受付（買取）の伝票を刷る時機（大王 2026-11-24 問答卡: 2 档・既定は「署名＋明細送信済み」・全店で 1 つ・管理者が変える）。
 * 押した瞬間に保存し全 PC にすぐ効く。変更は後端が「誰が・いつ・何から何へ」で残す。
 * 🔴 最高指示 111: 読み込み中も同じ高さの席を取る（後から差し込んで下を押し下げない）。記録の一覧は利用者が開く <details> だけ。
 */
export default function CounterPrintTriggerCard() {
  const { t } = useI18n();
  const [state, setState] = useState<CounterPrintSettings | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setState(await getCounterPrintSettings());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const pick = async (picked: CounterPrintTrigger) => {
    const send = counterPrintTriggerToSend(state?.printTrigger ?? null, picked, busy);
    if (!send) return;
    setBusy(true);
    try {
      setState(await updateCounterPrintSettings(send));
      toast.success(t('counterPrintTrigger.saved', { label: t(counterPrintTriggerLabelKey(send)) }));
    } catch (e) {
      toast.error(getApiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const last = state?.history?.[0];
  return (
    <Card data-testid="print-timing">
      <div className="p-4 space-y-3">
        <div>
          <p className="font-bold text-content">{t('counterPrintTrigger.title')}</p>
          <p className="text-sm text-content-secondary">{t('counterPrintTrigger.subtitle')}</p>
        </div>
        <div className="grid gap-2 md:grid-cols-2" role="group" aria-label={t('counterPrintTrigger.title')}>
          {COUNTER_PRINT_TRIGGERS.map((trigger) => {
            const on = state?.printTrigger === trigger;
            return (
              <button key={trigger} type="button" aria-pressed={on} disabled={!state || busy}
                data-testid={`print-timing-${trigger}`}
                onClick={() => void pick(trigger)}
                className={`rounded-xl border px-4 py-3 text-left max-md:min-h-touch disabled:cursor-default ${
                  on ? 'border-blue-500 bg-blue-600 text-white' : 'border-line text-content hover:bg-surface-hover'
                }`}>
                <span className="block font-medium">{t(counterPrintTriggerLabelKey(trigger))}</span>
                <span className={`block text-sm ${on ? 'text-white/90' : 'text-content-secondary'}`}>
                  {t(counterPrintTriggerHintKey(trigger))}
                </span>
              </button>
            );
          })}
        </div>
        {/* 1 行の席は常に取る（読み込み中・失敗・未変更・変更ありで字だけ替わる） */}
        <p className="text-xs text-content-secondary min-h-[1.25rem]" data-testid="print-timing-last">
          {failed ? (
            <button type="button" className="underline" onClick={() => void load()}>{t('counterPrintTrigger.loadFailed')}</button>
          ) : !state ? ' ' : last ? t('counterPrintTrigger.lastChange', {
            at: formatCounterPrintTriggerTime(last.at), by: last.by,
            from: t(counterPrintTriggerLabelKey(last.from)), to: t(counterPrintTriggerLabelKey(last.to)),
          }) : t('counterPrintTrigger.neverChanged')}
        </p>
        {/* 記録の一覧は常に席を取る（読み込み後に行が生えて下を押し下げない）。開くのは利用者だけ */}
        <details className="text-xs text-content-secondary" data-testid="print-timing-history">
          <summary className="cursor-pointer">{t('counterPrintTrigger.history')}</summary>
          <ul className="mt-1 space-y-0.5">
            {(state?.history ?? []).length === 0 && <li>{t('counterPrintTrigger.neverChanged')}</li>}
            {(state?.history ?? []).map((h, i) => (
                <li key={`${h.at}-${i}`}>{t('counterPrintTrigger.lastChange', {
                  at: formatCounterPrintTriggerTime(h.at), by: h.by,
                  from: t(counterPrintTriggerLabelKey(h.from)), to: t(counterPrintTriggerLabelKey(h.to)),
                })}</li>
              ))}
          </ul>
        </details>
      </div>
    </Card>
  );
}
