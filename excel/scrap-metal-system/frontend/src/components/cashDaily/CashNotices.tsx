import { useI18n } from '../../i18n/useI18n';
import type { DayNotice } from '../../hooks/useCashDailyDay';

/**
 * 1 日分の読み書きの知らせ（保存できなかった・取り出しすぎ など）。小窓を開いている間は小窓の中に出す ——
 * 画面に出すと暗い覆いの後ろに隠れ、① を直して保存に失敗しても気づけない（PR2）。置き場は 1 か所だけ（画面か、開いている小窓）。
 */
export default function CashNotices({ notices, onDismiss }: { notices: readonly DayNotice[]; onDismiss: (id: number) => void }) {
  const { t } = useI18n();
  if (notices.length === 0) return null;
  return (
    <div className="flex flex-col gap-1.5" aria-live="polite">
      {notices.map(n => (
        <div key={n.id} role={n.kind === 'error' ? 'alert' : 'status'} data-testid="cash-notice"
          className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-semibold ${n.kind === 'error'
            ? 'bg-red-50 text-red-800 dark:bg-red-950/40 dark:text-red-200' : 'bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200'}`}>
          <span className="flex-1">{t(n.textKey as 'cashDaily.saveFailed', n.vars)}</span>
          <button type="button" onClick={() => onDismiss(n.id)} aria-label="×" className="h-7 w-7 rounded-md hover:bg-black/5">×</button>
        </div>
      ))}
    </div>
  );
}
