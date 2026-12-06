import { useI18n } from '../../i18n/useI18n';
import { CASH_VIEWS, type CashView } from '../../utils/cashPeriodSummary';

const LABEL = {
  day: 'cashPeriod.view.day', month: 'cashPeriod.view.month', quarter: 'cashPeriod.view.quarter', year: 'cashPeriod.view.year',
} as const;

/**
 * 現金日結の「日／月／四半期／年」の切替（管理者だけに出す・出すかどうかは頁が決める）。
 * 日と月以降で同じ位置に置くので、切り替えても切替そのものは動かない（最高指示 111）。
 */
export default function CashViewSwitch({ view, onChange }: { view: CashView; onChange: (view: CashView) => void }) {
  const { t } = useI18n();
  return (
    <div role="radiogroup" aria-label={t('cashPeriod.switchLabel')} data-testid="cash-view-switch"
      className="inline-flex flex-none rounded-xl bg-surface-alt p-[3px]">
      {CASH_VIEWS.map(v => (
        <button key={v} type="button" role="radio" aria-checked={v === view} data-testid={`cash-view-${v}`}
          onClick={() => { if (v !== view) onChange(v); }}
          className={`h-9 min-w-[4.5rem] rounded-[9px] px-4 text-[15px] font-semibold ${v === view
            ? 'bg-surface-card text-content shadow-sm ring-1 ring-black/5 dark:ring-white/20' : 'text-content-secondary hover:text-content'}`}>
          {t(LABEL[v])}
        </button>
      ))}
    </div>
  );
}
