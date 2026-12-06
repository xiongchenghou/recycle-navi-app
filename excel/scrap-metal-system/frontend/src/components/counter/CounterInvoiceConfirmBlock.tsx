import { useI18n } from '../../i18n/useI18n';
import { formatInvoiceNumberForCounter, type CounterInvoiceAnswer, type CounterInvoiceConfirm } from '../../utils/counterInvoiceConfirm';

/**
 * 「資料の確認」の下の登録番号の块（D 草稿 v2 K6t6ZYrWzBgCeAp5Jvw8Ma ③）。
 *
 * <p>🔴 <b>高さ固定</b>（裁定 111）: 未選択・「合っています」・「違います」（黄色・番号に取消線・「戻す」）は
 * 同じ枠の中身が替わるだけ。資料の行と主釦は 1px も動かない。</p>
 * <p>釦は 56px を割らない（裁定 5-4）。</p>
 */
export function CounterInvoiceConfirmBlock({
  confirm, answer, onAnswer, disabled = false,
}: {
  confirm: CounterInvoiceConfirm;
  answer: CounterInvoiceAnswer;
  onAnswer: (answer: CounterInvoiceAnswer) => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const denied = answer === 'DENIED';
  return (
    <section data-testid="counter-invoice-confirm" data-answer={answer} aria-label={t('counterTablet.invoice.heading')}
      className={`mt-3 grid h-[188px] shrink-0 grid-cols-[minmax(0,1fr)_320px] grid-rows-[auto_1fr] gap-x-6 gap-y-1 overflow-hidden rounded-2xl border-[2.5px] px-6 py-3 ${denied
        ? 'border-[#e0b100] bg-[#fffaeb]' : 'border-[#0071e3] bg-[#f5f9ff]'}`}>
      <h3 className={`col-span-2 flex items-baseline gap-3 text-xl font-extrabold ${denied ? 'text-[#7a5a00]' : 'text-[#0058b0]'}`}>
        {t('counterTablet.invoice.heading')}
        {!denied && <small className="text-base font-semibold text-neutral-500">{t('counterTablet.invoice.headingSub')}</small>}
      </h3>
      <p data-testid="counter-invoice-number"
        className={`self-center whitespace-nowrap font-extrabold tabular-nums tracking-wider ${denied
          ? 'text-[40px] text-neutral-400 line-through decoration-[3px]' : 'text-[52px] text-neutral-900'}`}>
        {formatInvoiceNumberForCounter(confirm.number)}
      </p>
      <div className="flex flex-col justify-center gap-2">
        {denied ? (
          <>
            <p role="status" className="text-lg font-bold leading-snug text-[#5c4400]" data-testid="counter-invoice-denied-message">
              {t('counterTablet.invoice.deniedMessage')}
            </p>
            <button type="button" disabled={disabled} onClick={() => onAnswer('NONE')}
              className="counter-press min-h-[56px] rounded-xl border-2 border-neutral-300 bg-white text-lg font-bold text-neutral-700 disabled:opacity-50"
              data-testid="counter-invoice-undo">{t('counterTablet.invoice.undo')}</button>
          </>
        ) : (
          <>
            <button type="button" disabled={disabled} aria-pressed={answer === 'CONFIRMED'}
              onClick={() => onAnswer(answer === 'CONFIRMED' ? 'NONE' : 'CONFIRMED')}
              className="counter-press flex min-h-[64px] items-center gap-3 rounded-2xl border-2 border-[#0071e3] bg-white px-4 text-xl font-extrabold text-neutral-900 disabled:opacity-50"
              data-testid="counter-invoice-correct">
              <i aria-hidden className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg border-[3px] border-[#0071e3] text-2xl not-italic text-white ${answer === 'CONFIRMED' ? 'bg-[#0071e3]' : ''}`}>
                {answer === 'CONFIRMED' ? '✓' : ''}
              </i>
              {t('counterTablet.invoice.correct')}
            </button>
            <button type="button" disabled={disabled} onClick={() => onAnswer('DENIED')}
              className="counter-press min-h-[56px] rounded-xl border-2 border-neutral-300 bg-white text-lg font-bold text-neutral-700 disabled:opacity-50"
              data-testid="counter-invoice-wrong">{t('counterTablet.invoice.wrong')}</button>
          </>
        )}
      </div>
    </section>
  );
}
