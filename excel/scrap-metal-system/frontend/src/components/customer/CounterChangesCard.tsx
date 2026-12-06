import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/types';
import type { CounterChangeField, CounterChangeOutcome, CounterChangeRow } from '../../utils/counterChanges';
import EntryStatusDetails from './EntryStatusDetails';

const FIELD_LABEL: Record<CounterChangeField, TranslationKey> = {
  phone: 'counterChanges.field.phone',
  name: 'counterChanges.field.name',
  address: 'counterChanges.field.address',
  birthDate: 'counterChanges.field.birthDate',
};

const OUTCOME_LABEL: Record<CounterChangeOutcome, TranslationKey> = {
  filled: 'counterChanges.outcome.filled',
  kept: 'counterChanges.outcome.kept',
  slipOnly: 'counterChanges.outcome.slipOnly',
  pending: 'counterChanges.outcome.pending',
  fromIdOnSave: 'counterChanges.outcome.fromIdOnSave',
  fromId: 'counterChanges.outcome.fromId',
};

/** 主档がもう（または保存で）申告どおりになる行。琥珀で「変えていない」と区別する */
const OUTCOME_SETTLED: ReadonlySet<CounterChangeOutcome> = new Set(['filled', 'fromIdOnSave', 'fromId']);

/**
 * 受付で客が申告した値とマスタの<b>食い違い</b>を、前後並べて見せるカード（BOARD #43）。
 *
 * <p>🔴 <b>自然には消えない。</b>「確認した」を押すまで残す —— 以前の 8 秒のトーストは、
 * 操作員が秤を見ている間に消えていた。</p>
 *
 * <p>何を載せるか・行方の判断は {@code buildCounterChanges} が持つ。ここは並べるだけ。</p>
 */
export default function CounterChangesCard({ rows, onDismiss, compact = false }: {
  rows: CounterChangeRow[];
  onDismiss: () => void;
  compact?: boolean;
}) {
  const { t } = useI18n();
  if (rows.length === 0) return null;
  return (
    <EntryStatusDetails compact={compact} title={t('counterChanges.title', { count: rows.length })}
      tone="paused" testId="counter-changes-open"><section
      className="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 dark:border-amber-700 dark:bg-amber-950/40"
      aria-label={t('counterChanges.title', { count: rows.length })}
      data-testid="counter-changes-card"
    >
      <div className="flex items-start gap-3">
        <h3 className="shrink-0 pt-0.5 text-xs font-bold text-amber-800 dark:text-amber-300">
          {t('counterChanges.title', { count: rows.length })}
        </h3>
        <table className="min-w-0 flex-1 text-xs">
          <thead>
            <tr className="text-left text-content-secondary">
              <th className="w-12 font-normal" scope="col"><span className="sr-only">-</span></th>
              <th className="font-normal" scope="col">{t('counterChanges.before')}</th>
              <th className="font-normal" scope="col">{t('counterChanges.after')}</th>
              <th className="font-normal" scope="col">{t('counterChanges.record')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.field} data-testid={`counter-change-${row.field}`}>
                <th scope="row" className="whitespace-nowrap py-0.5 pr-2 text-left font-bold text-content">{t(FIELD_LABEL[row.field])}</th>
                <td className="break-all py-0.5 pr-2 text-content-secondary">
                  {row.before || t('counterChanges.empty')}
                </td>
                <td className="break-all py-0.5 pr-2 font-bold text-content">{row.after}</td>
                <td className={`py-0.5 ${OUTCOME_SETTLED.has(row.outcome) ? 'text-content' : 'text-amber-800 dark:text-amber-300'}`}>
                  {t(OUTCOME_LABEL[row.outcome])}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <button
          type="button"
          className="shrink-0 rounded-md bg-blue-600 px-3 py-1 text-xs font-bold text-white max-md:min-h-touch"
          onClick={onDismiss}
          data-testid="counter-changes-ok"
        >
          {t('counterChanges.ok')}
        </button>
      </div>
    </section></EntryStatusDetails>
  );
}
