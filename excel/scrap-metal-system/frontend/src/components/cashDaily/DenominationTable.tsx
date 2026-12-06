import { useRef } from 'react';
import { useI18n } from '../../i18n/useI18n';
import { CASH_DAILY_DENOMS, parseCount, type CashCounts } from '../../utils/cashDaily';

interface Props {
  /** 枚数をそのまま入れる（初期資金・数えた額・② の足す枚数）。旧 'add'（今の枚数に「＋」）は v3 で「＋ 補充する」へ替わり撤去 */
  mode: 'set';
  counts: CashCounts;
  onChange: (index: number, count: number) => void;
  disabled?: boolean;
  /** 先頭から Enter で進み、最後の枠で Enter を押したときに呼ばれる（次の塊へ移るため） */
  onLastEnter?: () => void;
  testId: string;
}

/**
 * 面額｜枚数｜金額 の 3 列の表。枚数は面額ごとに整数 1 つだけ（束・本・端数の欄は無い）。
 * 鍵盤: Enter／↓＝次の枠、Shift+Enter／↑＝前の枠（旧日結と同じ作法）。金額は枚数 × 面額で、画面側で計算する表示のみ。
 */
export default function DenominationTable({ counts, onChange, disabled, onLastEnter, testId }: Props) {
  const { t } = useI18n();
  const inputs = useRef<Array<HTMLInputElement | null>>([]);

  const move = (from: number, step: 1 | -1) => {
    const next = from + step;
    if (next >= 0 && next < CASH_DAILY_DENOMS.length) inputs.current[next]?.focus();
    else if (step === 1) onLastEnter?.();
  };
  const onKey = (i: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      move(i, e.shiftKey ? -1 : 1);
    } else if (e.key === 'ArrowDown') { e.preventDefault(); move(i, 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(i, -1); }
  };
  return (
    <table className="w-full tabular-nums" data-testid={testId}>
      <thead>
        <tr className="text-[11px] text-content-tertiary">
          <th className="px-2 py-1 text-left font-semibold">{t('cashDaily.col.denom')}</th>
          <th className="px-2 py-1 text-right font-semibold">{t('cashDaily.col.count')}</th>
          <th className="px-2 py-1 text-right font-semibold">{t('cashDaily.col.amount')}</th>
        </tr>
      </thead>
      <tbody>
        {CASH_DAILY_DENOMS.map((denom, i) => {
          const count = counts[i] ?? 0;
          return (
            <tr key={denom} className="border-t border-line" data-testid={`${testId}-row-${denom}`}>
              <td className="px-2 py-0.5 text-[13px] font-semibold text-content-secondary">{denom.toLocaleString('ja-JP')}</td>
              <td className="px-2 py-0.5 text-right">
                <input
                  ref={el => { inputs.current[i] = el; }}
                  inputMode="numeric" disabled={disabled}
                  value={count === 0 ? '' : String(count)} placeholder="0"
                  aria-label={t('cashDaily.count.aria', { denom: denom.toLocaleString('ja-JP') })}
                  data-testid={`${testId}-count-${denom}`}
                  onChange={e => onChange(i, parseCount(e.target.value))}
                  onKeyDown={e => onKey(i, e)}
                  className="h-7 w-14 rounded-md border border-line bg-surface-card px-1.5 text-right text-sm font-bold text-content disabled:opacity-50"
                />
              </td>
              <td className="px-2 py-0.5 text-right text-[13px] text-content" data-testid={`${testId}-amount-${denom}`}>{(count * denom).toLocaleString('ja-JP')}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
