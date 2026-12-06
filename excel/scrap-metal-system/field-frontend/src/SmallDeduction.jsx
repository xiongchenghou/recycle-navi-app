import { useT } from './Locale.jsx';
import { deductionAmounts, formatAmount } from './visitRecords.mjs';

export function DeductionSummary({row, index}) {
  const t = useT(), amounts = deductionAmounts(row, index);
  if (!amounts.deduction) return null;
  return <small className="c-deduction-summary">{t('実称')} {formatAmount(amounts.gross,'kg')} − {t('控除')} {formatAmount(amounts.deduction,'kg')} ＝ {t('正味')} {formatAmount(amounts.net,'kg')} kg</small>;
}

// Same keypad, two explicit targets; no extra page or save/sync action.
export function SmallDeduction({weight, deduction, setDeduction, target, setTarget}) {
  const t = useT();
  const net = Number(weight) - Number(deduction);
  return <div className="c-small-deduction">
    <button type="button" aria-pressed={target === 'weight'} onClick={() => setTarget('weight')}>{t('実称')} <b>{weight || '0'} kg</b></button>
    <button type="button" aria-pressed={target === 'deduction'} onClick={() => { if (deduction === '') setDeduction('0'); setTarget('deduction'); }}>{t('粉塵・ゴミの控除')} {deduction !== '' && <b>{deduction} kg</b>}</button>
    {deduction !== '' && <output>{t('正味')} <b className="c-num">{Number.isFinite(net) && net >= 0 ? formatAmount(net,'kg') : '—'}</b> kg</output>}
  </div>;
}
