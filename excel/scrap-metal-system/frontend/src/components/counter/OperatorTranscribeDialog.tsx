import { useState } from 'react';
import { Button, Modal } from '../ui';
import { useI18n } from '../../i18n/useI18n';
import {
  checkOperatorTranscribe,
  EMPTY_OPERATOR_TRANSCRIBE_FORM,
  type OperatorInputState,
  type OperatorTranscribeBody,
  type OperatorTranscribeField,
  type OperatorTranscribeForm,
} from '../../utils/counterOperatorTranscribe';

/**
 * 「我们代为输入」（大王 2026-10-07）。身分証を出せない客の氏名・住所・電話・年齢を、操作員が PC で転記して iPad へ渡す。
 *
 * <p>🔴 この窓が渡すのは<b>操作員が転記した申告</b>で、証件の提示でも客の手書きでもない。iPad では客が確認・直し・署名する。
 * 法定台帳には「証件の提示なし・申告＋署名」として出る —— それを<b>送る前に</b>小さく言う（提示済みにはならない）。</p>
 *
 * <p>判断（検証・整形）は純関数 `utils/counterOperatorTranscribe.ts`。ここは並べて送るだけ。</p>
 */
export default function OperatorTranscribeDialog({ state, onSubmit, onClose }: {
  state: OperatorInputState;
  onSubmit: (body: OperatorTranscribeBody) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [form, setForm] = useState<OperatorTranscribeForm>(state.form ?? EMPTY_OPERATOR_TRANSCRIBE_FORM);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const check = checkOperatorTranscribe(form);
  const errors = touched && !check.ok ? check.errors : {};

  const set = <K extends keyof OperatorTranscribeForm>(key: K, value: OperatorTranscribeForm[K]) => setForm((old) => ({ ...old, [key]: value }));

  const submit = async () => {
    setTouched(true);
    if (busy || !check.ok) return;
    setBusy(true);
    try {
      await onSubmit(check.body);
    } finally {
      setBusy(false);
    }
  };

  const field = (key: OperatorTranscribeField, labelKey: Parameters<typeof t>[0], extra?: { inputMode?: 'tel' | 'numeric'; autoComplete?: string }) => (
    <label className="block text-sm">
      <span className="font-bold text-content-secondary">{t(labelKey)}</span>
      <input
        className={`mt-1 w-full rounded-lg border bg-transparent p-2 ${errors[key] ? 'border-red-500' : 'border-line'}`}
        value={form[key]}
        onChange={(e) => set(key, e.target.value)}
        inputMode={extra?.inputMode}
        autoComplete="off"
        aria-invalid={errors[key] ? true : undefined}
        data-testid={`counter-operator-input-${key}`}
      />
      {errors[key] ? <span className="mt-0.5 block text-xs text-red-600" role="alert">{t(errors[key]!)}</span> : null}
    </label>
  );

  return (
    <Modal title={t('counterOperatorInput.title')} onClose={onClose} maxWidth="max-w-lg" closeLabel={t('counterOperatorInput.close')}>
      <form
        className="space-y-3 p-4"
        data-testid="counter-operator-input"
        onSubmit={(e) => { e.preventDefault(); void submit(); }}
      >
        <p className="text-xs text-content-secondary">{t('counterOperatorInput.subtitle')}</p>
        {state.transcribed ? (
          <p className="rounded-md border-l-4 border-blue-500 bg-blue-50 px-3 py-2 text-xs text-blue-900 dark:bg-blue-900/20 dark:text-blue-200" data-testid="counter-operator-input-sent">
            {t('counterOperatorInput.alreadySent')}
          </p>
        ) : null}
        {field('name', 'counterOperatorInput.name')}
        {field('address', 'counterOperatorInput.address')}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {field('phone', 'counterOperatorInput.phone', { inputMode: 'tel' })}
          {field('age', 'counterOperatorInput.age', { inputMode: 'numeric' })}
        </div>
        <fieldset className="space-y-1">
          <legend className="text-sm font-bold text-content-secondary">{t('counterOperatorInput.kind')}</legend>
          {(['INDIVIDUAL', 'SOLE_PROPRIETOR'] as const).map((kind) => (
            <label key={kind} className="mr-4 inline-flex min-h-10 max-md:min-h-touch cursor-pointer items-center gap-2 text-sm">
              <input type="radio" name="counter-operator-kind" checked={form.registrationKind === kind} onChange={() => set('registrationKind', kind)} />
              {t(`counterOperatorInput.kind.${kind}`)}
            </label>
          ))}
        </fieldset>
        <p className="rounded-md border-l-4 border-amber-500 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-900/20 dark:text-amber-200"
           data-testid="counter-operator-input-legal">
          {t('counterOperatorInput.legal')}
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>{t('counterOperatorInput.close')}</Button>
          <Button type="submit" disabled={busy} data-testid="counter-operator-input-send">
            {t('counterOperatorInput.send')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
