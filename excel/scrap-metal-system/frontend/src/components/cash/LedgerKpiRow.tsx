import type { LedgerTotals } from '../../utils/cashLedgerStats';
import type { LedgerDelta } from '../../utils/cashLedgerDelta';
import { useI18n } from '../../i18n/useI18n';

const fmtYen = (n: number) => `${n < 0 ? '-' : ''}¥${Math.abs(Math.round(n)).toLocaleString('ja-JP')}`;

/**
 * 環比バッジ。up/down は「良い/悪い」ではなく「多い/少ない」を中立に伝える —
 * 支出が増えるのは悪いこととは限らない（客が増えた結果でもある）ので、
 * 色は緑/赤の善悪ペアにしない（accent-blue/accent-amber の中立トーン）。
 */
function DeltaBadge({ delta }: { delta: LedgerDelta | null | undefined }) {
  if (!delta || delta.tone === 'none') return null;
  const toneClass =
    delta.tone === 'up'
      ? 'accent-blue-bg accent-blue'
      : delta.tone === 'down'
        ? 'accent-amber-bg accent-amber'
        : delta.tone === 'new'
          ? 'accent-cyan-bg accent-cyan'
          : 'bg-surface-hover text-content-secondary';
  const arrow = delta.tone === 'up' ? '▲' : delta.tone === 'down' ? '▼' : '';
  return (
    <span className={`system-caption system-number inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-semibold tabular-nums ${toneClass}`}>
      {arrow}
      {delta.text}
    </span>
  );
}

export interface LedgerKpiRowProps {
  totals: LedgerTotals;
  /** 環比。無ければバッジは出ない（読み込み中・データ不足） */
  deltas?: { count?: LedgerDelta; grossOut?: LedgerDelta } | null;
  /** バッジの基準の呼び名（「先月比」/「普段より」）。deltas が無ければ使わない */
  deltaLabel?: string;
}

/** 出納帳の統計区・KPI 帯。件数/現金支出/非現金支出/補充。数量・単価は商売の段に表示する */
export function LedgerKpiRow({ totals, deltas, deltaLabel }: LedgerKpiRowProps) {
  const { t } = useI18n();
  const cards: { label: string; value: string; delta?: LedgerDelta | null; note?: string }[] = [
    // 数値の書式は 'ja-JP' のまま — 桁区切りは中日で同じで、金額の見え方を言語で動かさない
    { label: t('ledger.kpi.count'), value: `${totals.count.toLocaleString('ja-JP')}${t('ledger.kpi.countUnit')}`, delta: deltas?.count },
    { label: t('ledger.kpi.cashOut'), value: fmtYen(totals.cashOut) },
    { label: t('ledger.kpi.nonCashOut'), value: fmtYen(totals.nonCashOut) },
    { label: t('ledger.kpi.grossOut'), value: fmtYen(totals.grossOut), delta: deltas?.grossOut },
    { label: t('ledger.kpi.refill'), value: fmtYen(totals.refill) },
  ];

  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5 gap-2">
      {cards.map((c) => (
        <div key={c.label} className="rounded-lg bg-surface-alt border border-line px-3 py-2 min-w-0">
          {/* ラベルとバッジは同じ行に並べない — 375px幅の実機で「▲+18%（同じ曜日の普段より）」の
              二行バッジがラベルを「件・」まで潰す事故を実測（2026-08-21）。バッジは値の下に外す */}
          <div className="system-caption text-[10px] font-medium text-content-tertiary uppercase truncate">{c.label}</div>
          <div className="system-number text-base font-bold text-content tabular-nums mt-0.5 break-words">{c.value}</div>
          {c.delta !== undefined && (
            <div className="mt-1">
              <DeltaBadge delta={c.delta} />
            </div>
          )}
          {c.note && <div className="system-caption text-[10px] text-content-tertiary mt-0.5">{c.note}</div>}
        </div>
      ))}
      {deltaLabel && (deltas?.count || deltas?.grossOut) && (
        <div className="system-caption col-span-full text-[10px] text-content-tertiary">{t('ledger.kpi.deltaBasis', { label: deltaLabel })}</div>
      )}
    </div>
  );
}
