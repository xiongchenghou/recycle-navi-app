import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer,
} from 'recharts';
import { useChartAxisColors } from '../../utils/chartColors';
import type { LedgerDailyPoint } from '../../utils/cashLedgerStats';
import { useI18n } from '../../i18n/useI18n';

/** 日付ラベルは月次のときだけ「M/D」に短縮する（日モードは1点しか無いので素通し） */
function shortDate(d: string): string {
  const parts = d.split('-');
  return parts.length === 3 ? `${Number(parts[1])}/${Number(parts[2])}` : d;
}

interface TooltipPayloadItem {
  payload: LedgerDailyPoint & { spend: number };
}

function DailyTooltip({ active, payload }: { active?: boolean; payload?: TooltipPayloadItem[] }) {
  const { t, locale } = useI18n();
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  const fmtYen = (n: number) => `¥${Math.round(n).toLocaleString(locale)}`;
  return (
    <div className="bg-surface-card border border-line rounded-lg shadow-lg px-3 py-2 text-xs space-y-0.5">
      <div className="font-semibold text-content">{p.date}</div>
      <div className="text-content-secondary">{t('ledger.chart.tooltipCount', { count: p.count })}</div>
      <div className="text-content-secondary">{t('ledger.chart.tooltipSpend', { spend: fmtYen(p.spend), cash: fmtYen(p.cashOut), nonCash: fmtYen(p.nonCashOut) })}</div>
      <div className="text-content-secondary">{t('ledger.chart.tooltipRefill', { amount: fmtYen(p.refill) })}</div>
    </div>
  );
}

export interface LedgerDailyChartProps {
  points: readonly LedgerDailyPoint[];
}

/**
 * 毎日の推移 — 支出（現金＋非現金）と補充の2本線。
 * 日モード（点が1つ）でも描画自体は成立する — 点1つの折れ線として出るだけで壊れない。
 */
export function LedgerDailyChart({ points }: LedgerDailyChartProps) {
  const { t, locale } = useI18n();
  const ax = useChartAxisColors();
  const data = points.map((p) => ({ ...p, spend: p.cashOut + p.nonCashOut, label: shortDate(p.date) }));

  if (points.length === 0) {
    return <div className="h-52 flex items-center justify-center text-content-tertiary text-sm">{t('ledger.chart.noData')}</div>;
  }

  return (
    <ResponsiveContainer width="100%" height={220}>
      <AreaChart data={data} margin={{ top: 4, right: 8, left: -16, bottom: 0 }}>
        <defs>
          <linearGradient id="gLedgerSpend" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.25} />
            <stop offset="95%" stopColor="#3b82f6" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke={ax.grid} />
        <XAxis dataKey="label" tick={{ fontSize: 11 }} stroke={ax.axis} />
        <YAxis tick={{ fontSize: 11 }} stroke={ax.axis} tickFormatter={(value) => new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 0 }).format(Number(value))} width={48} />
        <Tooltip content={<DailyTooltip />} />
        <Legend
          formatter={(v: string) => (v === 'spend' ? t('ledger.chart.spend') : t('ledger.chart.refill'))}
          wrapperStyle={{ fontSize: 11 }}
        />
        <Area
          type="monotone" dataKey="spend" name="spend"
          stroke="#3b82f6" fill="url(#gLedgerSpend)" strokeWidth={2.5}
          isAnimationActive={data.length > 1}
        />
        <Area
          type="monotone" dataKey="refill" name="refill"
          stroke="#10b981" fill="none" strokeWidth={2} strokeDasharray="5 5"
          isAnimationActive={data.length > 1}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}
