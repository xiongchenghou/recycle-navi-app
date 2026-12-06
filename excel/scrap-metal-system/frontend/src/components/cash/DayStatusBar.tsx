import type { CashDayStatus, NextAction } from '../../utils/cashDayStatus';
import { useI18n } from '../../i18n/useI18n';

/**
 * 締めステータス帯 — その日が「まだ締めていない / 締めた / 締めた後に変わった」を
 * 画面最上部で一目にする。設計: docs/DESIGN-cash-page-redesign.md §1-1
 *
 * 差額 0 で締めた日に何も出ない従来の穴（不満④）をここで塞ぐ。
 * closed-stale は既存 DifferenceWarning と二重に出るが、帯は要約・バーは詳細で役割が違う。
 */

const fmtYen = (n: number) => `${n < 0 ? '-' : ''}¥${Math.abs(Math.round(n)).toLocaleString('ja-JP')}`;

const fmtTime = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

export default function DayStatusBar({
  status,
  actions,
  onGo,
}: {
  status: CashDayStatus | null;
  actions: NextAction[];
  onGo: (target: NextAction['target']) => void;
}) {
  const { t } = useI18n();
  if (!status || status.kind === 'range') return null;

  if (status.kind === 'closed') {
    return (
      <div className="rounded-xl border accent-green-border accent-green-bg px-4 py-3 flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="text-sm font-bold accent-green shrink-0">
          {t('ledgerTab.dayStatus.closedLabel', { time: fmtTime(status.closedAt), closedBy: status.closedBy })}
        </span>
        <span className="text-xs text-content-secondary tabular-nums">
          {t('ledgerTab.dayStatus.measuredVsExpected', { counted: fmtYen(status.counted), expected: fmtYen(status.expected) })}
        </span>
        {status.difference === null ? (
          <span className="text-xs text-content-tertiary">
            {t('ledgerTab.dayStatus.noDiffFirstCount')}
          </span>
        ) : (
          <span
            className={`text-xs font-semibold tabular-nums ${
              status.difference === 0 ? 'accent-green' : 'accent-red'
            }`}
          >
            {t('ledgerTab.dayStatus.diffLabel', { diff: fmtYen(status.difference) })}
          </span>
        )}
      </div>
    );
  }

  // open / closed-stale — 未処理がある帯。次にやることを最大 2 件出す
  const shown = actions.slice(0, 2);
  const rest = actions.length - shown.length;
  const isStale = status.kind === 'closed-stale';

  return (
    <div
      className={`rounded-xl border px-4 py-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 ${
        isStale ? 'accent-red-border accent-red-bg' : 'accent-amber-border accent-amber-bg'
      }`}
    >
      <span className={`text-sm font-bold shrink-0 ${isStale ? 'accent-red' : 'accent-amber'}`}>
        {isStale ? t('ledgerTab.dayStatus.staleTitle') : t('ledgerTab.dayStatus.openTitle')}
      </span>
      {isStale && status.kind === 'closed-stale' && (
        <span className="text-xs text-content-secondary tabular-nums">
          {t('ledgerTab.dayStatus.staleComparison', { saved: fmtYen(status.savedExpected), current: fmtYen(status.currentExpected) })}
        </span>
      )}
      {shown.length > 0 && (
        <span className="text-xs text-content-secondary shrink-0">{t('ledgerTab.dayStatus.nextActionsLabel')}</span>
      )}
      {shown.map((a, i) => (
        <button
          key={a.id}
          type="button"
          onClick={() => onGo(a.target)}
          className="max-md:min-h-touch px-3 text-sm md:px-2.5 md:py-1 md:text-xs rounded-lg border border-line bg-surface-card text-content
            hover:bg-surface-hover transition-colors"
        >
          {i + 1}. {a.label}
        </button>
      ))}
      {rest > 0 && <span className="text-xs text-content-tertiary">{t('ledgerTab.dayStatus.moreActionsCount', { n: rest })}</span>}
    </div>
  );
}
