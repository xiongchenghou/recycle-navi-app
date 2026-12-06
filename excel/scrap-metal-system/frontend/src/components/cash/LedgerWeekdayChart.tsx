import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell } from 'recharts';
import { useChartAxisColors } from '../../utils/chartColors';
import type { LedgerWeekdayBucket } from '../../utils/cashLedgerStats';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n';

const fmtYen = (n: number) => `¥${Math.round(n).toLocaleString('ja-JP')}`;
const fmtCompact = (n: number) => (Math.abs(n) >= 10000 ? `${Math.round(n / 10000)}万` : `${Math.round(n)}`);

/** 土日は色を変える — 「土曜は現金を多めに用意する」を目で拾いやすくする */
const WEEKEND_COLOR = '#f59e0b';
const WEEKDAY_COLOR = '#3b82f6';

/**
 * 曜日の番号 → 画面用のキー。
 *
 * <p><b>{@link LedgerWeekdayBucket.label}（日本語の「日」「月」…）は使わない。</b>
 * あれは <code>cashLedgerStatsCsv.ts</code> が CSV へそのまま書いており、
 * 画面の言語で変えてはいけない値だから。画面は番号（<code>getDay()</code> 基準・
 * 0 = 日曜）から引き直す。</p>
 */
function weekdayKey(weekday: number, short: boolean): TranslationKey {
  const i = Number.isInteger(weekday) && weekday >= 0 && weekday <= 6 ? weekday : 0;
  return (short ? `ledger.weekdayShort.${i}` : `ledger.weekday.${i}`) as TranslationKey;
}

function WeekdayTooltip({ active, payload }: { active?: boolean; payload?: { payload: LedgerWeekdayBucket }[] }) {
  const { t } = useI18n();
  if (!active || !payload?.length) return null;
  const b = payload[0].payload;
  const dayName = t(weekdayKey(b.weekday, false));
  if (b.dayCount === 0) {
    return (
      <div className="bg-surface-card border border-line rounded-lg shadow-lg px-3 py-2 text-xs">
        <div className="font-semibold text-content">{dayName}</div>
        <div className="text-content-tertiary">{t('ledger.chart.noDayInWindow')}</div>
      </div>
    );
  }
  return (
    <div className="bg-surface-card border border-line rounded-lg shadow-lg px-3 py-2 text-xs space-y-0.5">
      <div className="font-semibold text-content">
        {t('ledger.chart.weekdayWithDays', { day: dayName, count: b.dayCount })}
      </div>
      <div className="text-content-secondary">
        {t('ledger.chart.weekdayAvg', { amount: fmtYen(b.avgTotal), count: b.avgCount.toFixed(1) })}
      </div>
    </div>
  );
}

export interface LedgerWeekdayChartProps {
  buckets: readonly LedgerWeekdayBucket[];
}

/** 曜日別の1日平均現金支出。直近90日の窓を母数にする（暦日基準 — 0件の日も1日と数える） */
export function LedgerWeekdayChart({ buckets }: LedgerWeekdayChartProps) {
  const { t } = useI18n();
  const ax = useChartAxisColors();
  const hasData = buckets.some((b) => b.dayCount > 0);

  if (!hasData) {
    return <div className="h-52 flex items-center justify-center text-content-tertiary text-sm">{t('ledger.chart.needs90Days')}</div>;
  }

  return (
    <ResponsiveContainer width="100%" height={220}>
      <BarChart data={[...buckets]} margin={{ top: 4, right: 8, left: -16, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke={ax.grid} />
        <XAxis
          dataKey="weekday"
          tickFormatter={(w: number) => t(weekdayKey(w, true))}
          tick={{ fontSize: 11 }}
          stroke={ax.axis}
        />
        <YAxis tick={{ fontSize: 11 }} stroke={ax.axis} tickFormatter={fmtCompact} width={48} />
        <Tooltip content={<WeekdayTooltip />} />
        <Bar dataKey="avgTotal" radius={[4, 4, 0, 0]}>
          {buckets.map((b) => (
            <Cell key={b.weekday} fill={b.weekday === 0 || b.weekday === 6 ? WEEKEND_COLOR : WEEKDAY_COLOR} />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}
