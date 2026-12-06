import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { statsApi, type PurchasePeriodProduct, type PurchasePeriodSummary, type PurchasePeriodUnit } from '../../api/statistics';
import { useLayer } from '../../hooks/useLayer';
import { buildHistoryUrl } from '../../utils/historyLinks';
import Modal from '../ui/Modal';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/types';
import LoadGate from '../ui/LoadGate';
import Skeleton from '../ui/Skeleton';
import {
  barHeights, canGoNext, daysCounted, deltaPercent, isPeriodInProgress, md, num, OTHER_PAYMENT_COLOR, PAYMENT_COLORS,
  periodLabel, periodRows, periodYen, productShare, shareWidths, shiftPeriod, type PeriodRow,
} from '../../utils/cashPeriodSummary';

export type PeriodLoader = (unit: PurchasePeriodUnit, anchor: string) => Promise<PurchasePeriodSummary>;

const defaultLoader: PeriodLoader = (unit, anchor) => statsApi.getPurchasePeriod(unit, anchor).then(r => r.data);

const PAY_LABEL: Record<string, TranslationKey> = {
  CASH: 'cashPeriod.pay.CASH', MONTHLY: 'cashPeriod.pay.MONTHLY', TRANSFER: 'cashPeriod.pay.TRANSFER', PAY_LATER: 'cashPeriod.pay.PAY_LATER',
};
const HERO_CURRENT: Record<PurchasePeriodUnit, TranslationKey> = {
  MONTH: 'cashPeriod.hero.current.MONTH', QUARTER: 'cashPeriod.hero.current.QUARTER', YEAR: 'cashPeriod.hero.current.YEAR',
};
const COMPARE_PART: Record<PurchasePeriodUnit, TranslationKey> = {
  MONTH: 'cashPeriod.compare.MONTH', QUARTER: 'cashPeriod.compare.QUARTER', YEAR: 'cashPeriod.compare.YEAR',
};
const COMPARE_FULL: Record<PurchasePeriodUnit, TranslationKey> = {
  MONTH: 'cashPeriod.compareFull.MONTH', QUARTER: 'cashPeriod.compareFull.QUARTER', YEAR: 'cashPeriod.compareFull.YEAR',
};

const card = 'min-w-0 rounded-[18px] border border-line bg-surface-card';

/**
 * 現金日結の「月／四半期／年」まとめ（管理者だけ・大王 2026-10-25 問答卡・D 草稿 81QaHsgRBDSgEtiSK6jo2v「照这版做」）。
 * 最高指示 120 ④: 1 本の要求が返るまで同じ形の骨架、返ったら一度で画く。期間を替えると骨架からやり直す。
 * 判断（期間の暦・比・柱の高さ・行の並び）は utils/cashPeriodSummary。
 */
export default function CashPeriodView({ unit, anchor, today, switcher, onAnchor, load = defaultLoader }: {
  unit: PurchasePeriodUnit;
  anchor: string;
  today: string;
  switcher: ReactNode;
  onAnchor: (anchor: string) => void;
  load?: PeriodLoader;
}) {
  const { t } = useI18n();
  const key = `${unit}|${anchor}`;
  const [reloadSeq, setReloadSeq] = useState(0);
  const [result, setResult] = useState<{ key: string; seq: number; data?: PurchasePeriodSummary; failed?: boolean } | null>(null);
  useEffect(() => {
    let alive = true;
    load(unit, anchor).then(
      data => { if (alive) setResult({ key, seq: reloadSeq, data }); },
      () => { if (alive) setResult({ key, seq: reloadSeq, failed: true }); },
    );
    return () => { alive = false; };
  }, [unit, anchor, key, reloadSeq, load]);
  const current = result && result.key === key && result.seq === reloadSeq ? result : null;
  const label = periodLabel(unit, anchor);
  const labelText = t(label.key as TranslationKey, label.params);
  const nextOk = canGoNext(unit, anchor, today);
  const arrow = 'h-10 w-10 flex-none rounded-[10px] border border-line bg-surface-card text-lg font-bold text-content hover:bg-surface-alt disabled:cursor-not-allowed disabled:opacity-40';

  return (
    <div className="flex min-w-0 flex-col gap-3" data-testid="cash-period-view" data-unit={unit}>
      <div className="flex flex-wrap items-center gap-3">
        {switcher}
        <nav className="flex flex-wrap items-center gap-2.5 md:ml-auto" aria-label={t('cashPeriod.navLabel')}>
          <button type="button" className={arrow} onClick={() => onAnchor(shiftPeriod(unit, anchor, -1))}
            aria-label={t('cashPeriod.prev')} data-testid="cash-period-prev">‹</button>
          <b className="min-w-[9rem] text-center text-xl font-bold text-content tabular-nums" data-testid="cash-period-label">{labelText}</b>
          <button type="button" className={arrow} disabled={!nextOk} onClick={() => onAnchor(shiftPeriod(unit, anchor, 1))}
            aria-label={t('cashPeriod.next')} data-testid="cash-period-next">›</button>
          {/* 「時点」の行は中身が来るまで場所だけ取る（来ても幅以外は変わらない） */}
          <span className="min-w-[13rem] text-sm text-content-secondary tabular-nums" data-testid="cash-period-asof">
            {current?.data ? asOfText(t, current.data) : ' '}
          </span>
        </nav>
      </div>
      <LoadGate settled={current !== null} skeleton={<PeriodSkeleton />} resetKey={`${key}|${reloadSeq}`} testId="cash-period-skeleton">
        {current?.data
          ? <PeriodBody s={current.data} today={today} periodText={labelText} />
          : (
            <div role="alert" className="flex items-center gap-3 rounded-[18px] border border-red-200 bg-red-50 px-4 py-3 text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
              <span className="flex-1 font-semibold">{t('cashPeriod.loadFailed')}</span>
              <button type="button" onClick={() => setReloadSeq(n => n + 1)} data-testid="cash-period-retry"
                className="h-10 rounded-lg border border-red-300 px-3 font-bold">{t('cashPeriod.retry')}</button>
            </div>
          )}
      </LoadGate>
    </div>
  );
}

type T = ReturnType<typeof useI18n>['t'];

function asOfText(t: T, s: PurchasePeriodSummary): string {
  return isPeriodInProgress(s)
    ? t('cashPeriod.asOfToday', { from: md(s.from), to: md(s.to) })
    : t('cashPeriod.asOfClosed', { from: md(s.from), to: md(s.to) });
}

function PeriodBody({ s, today, periodText }: { s: PurchasePeriodSummary; today: string; periodText: string }) {
  const { t, locale } = useI18n();
  const rows = useMemo(() => periodRows(s, today), [s, today]);
  const inProgress = isPeriodInProgress(s);
  const heroLabel = inProgress ? t(HERO_CURRENT[s.unit]) : t('cashPeriod.hero.past', { period: periodText });
  const base = inProgress ? t(COMPARE_PART[s.unit]) : t(COMPARE_FULL[s.unit]);
  const cmp = s.comparison;
  const pct = deltaPercent(s.totalAmount, cmp.totalAmount);
  const diff = s.totalAmount - cmp.totalAmount;
  const range = { from: md(cmp.from), to: md(cmp.to) };
  const deltaText = pct === null
    ? t('cashPeriod.delta.noBase', { base, ...range })
    : diff === 0 ? t('cashPeriod.delta.same', { base, ...range })
      : t(diff > 0 ? 'cashPeriod.delta.up' : 'cashPeriod.delta.down',
        { base, ...range, amount: periodYen(Math.abs(diff)), pct: `${pct > 0 ? '+' : ''}${pct.toFixed(1)}` });
  const parts = s.payments.filter(p => PAY_LABEL[p.method] || p.amount !== 0);
  const widths = shareWidths(parts.map(p => p.amount));
  const days = daysCounted(s);
  const weekday = useMemo(() => new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }), [locale]);
  const byDay = s.unit === 'MONTH';

  const rowLabel = (r: PeriodRow) => byDay
    ? `${md(r.start)}（${weekday.format(new Date(`${r.start}T00:00:00Z`))}）`
    : t('cashPeriod.table.monthRow', { month: r.month ?? 0 });

  return (
    <div className="flex min-w-0 flex-col gap-3 tabular-nums" data-testid="cash-period-body">
      <div className="grid min-w-0 gap-3 xl:grid-cols-[1.25fr_1fr]">
        <section className={`${card} px-5 py-5 md:px-7 md:py-6`} data-testid="cash-period-hero">
          <div className="text-base font-semibold text-content-secondary">
            {heroLabel}<span className="ml-1">{t('cashPeriod.hero.range', { from: md(s.from), to: md(s.to) })}</span>
          </div>
          <div className="my-1.5 break-all text-5xl font-extrabold leading-tight tracking-tight text-content md:text-[64px]" data-testid="cash-period-total">
            {periodYen(s.totalAmount)}
          </div>
          <div className="flex flex-wrap gap-x-6 gap-y-1 text-base text-content-secondary" data-testid="cash-period-payments">
            {parts.map(p => (
              <span key={p.method} className="whitespace-nowrap" data-testid={`cash-period-pay-${p.method}`}>
                <span aria-hidden="true" className="mr-1.5 inline-block h-2.5 w-2.5 rounded-[3px]" style={{ background: PAYMENT_COLORS[p.method] ?? OTHER_PAYMENT_COLOR }} />
                {PAY_LABEL[p.method] ? t(PAY_LABEL[p.method]) : t('cashPeriod.pay.other')}
                <b className="ml-1.5 text-lg text-content">{periodYen(p.amount)}</b>
              </span>
            ))}
          </div>
          <div className="my-3.5 flex h-2.5 overflow-hidden rounded-full bg-surface-alt" aria-hidden="true">
            {parts.map((p, i) => <span key={p.method} style={{ width: `${widths[i]}%`, background: PAYMENT_COLORS[p.method] ?? OTHER_PAYMENT_COLOR }} />)}
          </div>
          <span className="inline-flex rounded-full bg-surface-alt px-3.5 py-1 text-[15px] text-content" data-testid="cash-period-delta">{deltaText}</span>
          <UnprintedNote s={s} />
        </section>

        <section className={`${card} grid grid-cols-2`} data-testid="cash-period-kpis">
          <Kpi label={t('cashPeriod.kpi.slips')} value={num(s.slipCount)} unit={t('cashPeriod.unit.slips')}
            sub={t('cashPeriod.kpi.slipsSub', { base, n: num(cmp.slipCount) })} pos="tl" testId="cash-period-kpi-slips" />
          <Kpi label={t('cashPeriod.kpi.customers')} value={num(s.customerCount)} unit={t('cashPeriod.unit.people')}
            sub={t('cashPeriod.kpi.customersSub', { n: num(s.newCustomerCount), e: num(s.existingCustomerCount) })} pos="tr" testId="cash-period-kpi-customers" />
          <Kpi label={t('cashPeriod.kpi.weight')} value={num(s.kgWeight)} unit="kg"
            sub={t('cashPeriod.kpi.weightSub', { kg: num(s.kgWeight / Math.max(1, days)) })} pos="bl" testId="cash-period-kpi-weight" />
          <Kpi label={t('cashPeriod.kpi.avg')} value={periodYen(s.avgAmountPerSlip)}
            sub={t('cashPeriod.kpi.avgSub', { base, amount: periodYen(cmp.avgAmountPerSlip) })} pos="br" testId="cash-period-kpi-avg" />
        </section>
      </div>

      <section className={`${card} px-4 py-4 md:px-6 md:py-5`} data-testid="cash-period-chart">
        <h2 className="mb-3 flex flex-wrap items-baseline gap-3 text-lg font-bold text-content">
          {t(byDay ? 'cashPeriod.chart.titleDay' : 'cashPeriod.chart.titleMonth')}
          <small className="text-sm font-normal text-content-secondary">{t('cashPeriod.chart.hint')}</small>
          <small className="ml-auto text-xs font-normal text-content-secondary">{t('cashPeriod.chart.max', { amount: periodYen(Math.max(0, ...rows.map(r => r.amount))) })}</small>
        </h2>
        <BarChart rows={rows} label={r => (byDay ? String(r.day) : t('cashPeriod.table.monthRow', { month: r.month ?? 0 }))} />
      </section>

      <div className="grid min-w-0 gap-3 xl:grid-cols-2">
        <section className={`${card} overflow-x-auto px-3 py-4 md:px-6 md:py-5`} data-testid="cash-period-ledger">
          <h2 className="mb-3 text-lg font-bold text-content">
            {t(byDay ? 'cashPeriod.table.titleDay' : 'cashPeriod.table.titleMonth', { period: periodText })}
          </h2>
          <table className="w-full border-collapse text-[13px] md:text-[15px]">
            <thead>
              <tr className="border-b border-line text-[13px] text-content-secondary">
                <th className="px-1.5 py-1.5 md:px-2.5 text-left font-semibold">{t(byDay ? 'cashPeriod.table.date' : 'cashPeriod.table.month')}</th>
                <th className="px-1.5 py-1.5 md:px-2.5 text-right font-semibold">{t('cashPeriod.table.slips')}</th>
                <th className="px-1.5 py-1.5 md:px-2.5 text-right font-semibold">{t('cashPeriod.table.amount')}</th>
                <th className="hidden px-1.5 py-1.5 text-right font-semibold sm:table-cell md:px-2.5">{t('cashPeriod.table.cash')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.start} data-testid="cash-period-row" data-future={r.future || undefined} data-today={r.today || undefined}
                  className={`border-b border-line/50 ${r.today ? 'bg-blue-50 font-bold dark:bg-blue-950/40' : ''} ${r.future ? 'text-content-tertiary' : 'text-content'}`}>
                  <td className={`whitespace-nowrap px-1.5 py-1 md:px-2.5 text-left ${!r.future && r.weekday === 0 ? 'text-red-600 dark:text-red-300' : ''} ${!r.future && r.weekday === 6 ? 'text-blue-600 dark:text-blue-300' : ''}`}>
                    {rowLabel(r)}{r.today && <span className="ml-1">{t(byDay ? 'cashPeriod.table.today' : 'cashPeriod.table.monthToDate', { date: md(s.to) })}</span>}
                  </td>
                  <td className="px-1.5 py-1 md:px-2.5 text-right">{r.future ? '—' : num(r.slipCount)}</td>
                  <td className="px-1.5 py-1 md:px-2.5 text-right">{r.future ? '—' : periodYen(r.amount)}</td>
                  <td className="hidden px-1.5 py-1 text-right sm:table-cell md:px-2.5">{r.future ? '—' : periodYen(r.cashAmount)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-content text-[15px] font-extrabold text-content md:text-[17px]" data-testid="cash-period-ledger-total">
                <td className="whitespace-nowrap px-1.5 pt-2 md:px-2.5 text-left">{t('cashPeriod.table.total', { days: num(days) })}</td>
                <td className="px-1.5 pt-2 md:px-2.5 text-right">{num(s.slipCount)}</td>
                <td className="px-1.5 pt-2 md:px-2.5 text-right">{periodYen(s.totalAmount)}</td>
                <td className="hidden px-1.5 pt-2 text-right sm:table-cell md:px-2.5">{periodYen(s.payments.find(p => p.method === 'CASH')?.amount ?? 0)}</td>
              </tr>
            </tfoot>
          </table>
        </section>

        <div className="flex min-w-0 flex-col gap-3">
          <ProductRanking s={s} />
          <CustomerRanking s={s} />
        </div>
      </div>
      <p className="text-xs text-content-secondary" data-testid="cash-period-scope">{t('cashPeriod.scope')}</p>
    </div>
  );
}

const UNPRINTED_LAYER = 'cash-period-unprinted';

/**
 * 合計に入っていない未印刷の仕入伝票（大王 2026-11-02 問答卡「标出来＋给清单」）。口径は変えず「含まない」と言うだけ。
 * 行はいつも取っておく（裁定 111）。押すと一覧 —— 印刷するか作廃するかは伝票ごとに操作員が決める（取引履歴へ）。
 */
function UnprintedNote({ s }: { s: PurchasePeriodSummary }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  useLayer(UNPRINTED_LAYER, open);
  const count = s.unprintedSlipCount ?? 0;
  const rows = s.unprintedSlips ?? [];
  return (
    <div className="mt-2 min-h-[28px]" data-testid="cash-period-unprinted-slot">
      {count > 0 && (
        <button type="button" onClick={() => setOpen(true)} data-testid="cash-period-unprinted"
          className="inline-flex min-h-[28px] items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-3 text-sm font-semibold text-amber-800 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
          {t('cashPeriod.unprinted.note', { n: num(count), amount: periodYen(s.unprintedAmount ?? 0) })}
          <span aria-hidden="true">›</span>
        </button>
      )}
      {open && (
        <Modal title={t('cashPeriod.unprinted.title', { n: num(count) })} onClose={() => setOpen(false)} maxWidth="max-w-2xl" mobileFull>
          <div className="px-4 py-3 md:px-6" data-testid="cash-period-unprinted-list">
            <p className="mb-3 text-sm text-content-secondary">{t('cashPeriod.unprinted.hint')}</p>
            <table className="w-full border-collapse text-[14px] tabular-nums md:text-[15px]">
              <thead>
                <tr className="border-b border-line text-[13px] text-content-secondary">
                  <th className="px-2 py-1.5 text-left font-semibold">{t('cashPeriod.unprinted.col.slipNo')}</th>
                  <th className="px-2 py-1.5 text-left font-semibold">{t('cashPeriod.unprinted.col.date')}</th>
                  <th className="px-2 py-1.5 text-right font-semibold">{t('cashPeriod.unprinted.col.amount')}</th>
                  <th className="px-2 py-1.5 text-left font-semibold">{t('cashPeriod.unprinted.col.plate')}</th>
                  <th className="hidden px-2 py-1.5 text-left font-semibold sm:table-cell">{t('cashPeriod.unprinted.col.payment')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(r => (
                  <tr key={r.id} className="border-b border-line/50 text-content" data-testid="cash-period-unprinted-row">
                    <td className="px-2 py-1.5 text-left">
                      {r.slipNo
                        ? <Link to={buildHistoryUrl({ slipNo: r.slipNo })} className="font-semibold text-[#0071e3] underline-offset-2 hover:underline dark:text-[#64a8f5]">{r.slipNo}</Link>
                        : '—'}
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-left">{r.date ? md(r.date) : '—'}</td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-right">{periodYen(r.amount)}</td>
                    <td className="px-2 py-1.5 text-left">{r.plateNo || '—'}</td>
                    <td className="hidden px-2 py-1.5 text-left sm:table-cell">
                      {r.paymentMethod && PAY_LABEL[r.paymentMethod] ? t(PAY_LABEL[r.paymentMethod]) : t('cashPeriod.pay.other')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length < count && (
              <p className="mt-2 text-sm text-content-secondary" data-testid="cash-period-unprinted-more">
                {t('cashPeriod.unprinted.more', { shown: num(rows.length), n: num(count) })}
              </p>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}

function Kpi({ label, value, unit, sub, pos, testId }: {
  label: string; value: string; unit?: string; sub: string; pos: 'tl' | 'tr' | 'bl' | 'br'; testId: string;
}) {
  const border = { tl: '', tr: 'border-l', bl: 'border-t', br: 'border-l border-t' }[pos];
  return (
    <div className={`min-w-0 border-line/70 px-4 py-4 md:px-6 md:py-5 ${border}`} data-testid={testId}>
      <div className="text-[15px] font-semibold text-content-secondary">{label}</div>
      <div className="mt-1 break-all text-[28px] font-extrabold leading-tight text-content md:text-4xl">
        {value}{unit && <small className="ml-1 text-base font-semibold text-content-secondary md:text-lg">{unit}</small>}
      </div>
      <div className="mt-0.5 text-sm text-content-secondary">{sub}</div>
    </div>
  );
}

/** 柱は CSS の高さだけ（字が伸び縮みしないよう SVG にしない）。今日は濃い青・これからは灰色の低い台 */
function BarChart({ rows, label }: { rows: PeriodRow[]; label: (r: PeriodRow) => string }) {
  const heights = barHeights(rows.map(r => (r.future ? 0 : r.amount)));
  return (
    <div aria-hidden="true">
      <div className="relative flex h-[190px] items-end gap-[3px] border-b border-line">
        {[25, 50, 75].map(f => <span key={f} className="pointer-events-none absolute inset-x-0 border-t border-line/50" style={{ bottom: `${f}%` }} />)}
        {rows.map((r, i) => (
          <div key={r.start} className="relative flex h-full min-w-0 flex-1 items-end justify-center">
            <span data-testid="cash-period-bar" className={`w-[64%] rounded-t-[3px] ${r.future ? 'bg-surface-alt' : r.today ? 'bg-[#0071e3]' : 'bg-[#9cc3f5] dark:bg-[#2f5f99]'}`}
              style={{ height: r.future ? '6px' : `${heights[i]}%` }} />
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-[3px]">
        {rows.map(r => (
          <span key={r.start} className={`min-w-0 flex-1 overflow-hidden text-center text-[11px] ${r.weekday === 0 ? 'text-red-600 dark:text-red-300' : r.weekday === 6 ? 'text-blue-600 dark:text-blue-300' : 'text-content-secondary'}`}>
            {label(r)}
          </span>
        ))}
      </div>
    </div>
  );
}

function quantityText(p: PurchasePeriodProduct): string {
  const kg = p.kgWeight ? `${num(p.kgWeight, 1)} kg` : '';
  const other = p.otherQuantity && p.otherUnit ? `${num(p.otherQuantity, 1)} ${p.otherUnit}` : '';
  return [kg, other].filter(Boolean).join(' ＋ ') || '—';
}

function ProductRanking({ s }: { s: PurchasePeriodSummary }) {
  const { t } = useI18n();
  const other = s.otherProducts;
  const rows: { no: string; name: string; p: PurchasePeriodProduct; muted: boolean }[] = s.topProducts.map((p, i) => ({ no: String(i + 1), name: p.name ?? '', p, muted: false }));
  if (other) rows.push({
    no: '', p: other, muted: true,
    name: other.count ? t('cashPeriod.products.other', { n: num(other.count) }) : t('cashPeriod.products.otherAdjust'),
  });
  return (
    <section className={`${card} overflow-x-auto px-3 py-4 md:px-6 md:py-5`} data-testid="cash-period-products">
      <h2 className="mb-3 flex items-baseline gap-3 text-lg font-bold text-content">
        {t('cashPeriod.products.title')}<small className="text-sm font-normal text-content-secondary">{t('cashPeriod.products.hint')}</small>
      </h2>
      {rows.length === 0
        ? <p className="py-6 text-center text-content-secondary">{t('cashPeriod.empty')}</p>
        : (
          <table className="w-full border-collapse text-[13px] md:text-[15px]">
            <thead>
              <tr className="border-b border-line text-[13px] text-content-secondary">
                <th className="px-1.5 py-1.5 md:px-2.5 text-left font-semibold">{t('cashPeriod.products.col.name')}</th>
                <th className="px-1.5 py-1.5 md:px-2.5 text-right font-semibold">{t('cashPeriod.products.col.weight')}</th>
                <th className="px-1.5 py-1.5 md:px-2.5 text-right font-semibold">{t('cashPeriod.products.col.amount')}</th>
                <th className="px-1.5 sm:w-[34%] py-1.5 md:px-2.5 text-left font-semibold">{t('cashPeriod.products.col.share')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => {
                const share = productShare(r.p.amount, s.productsTotal);
                return (
                  <tr key={`${r.no}-${r.name}`} className="border-b border-line/50 text-content" data-testid="cash-period-product">
                    <td className="px-1.5 py-1 md:px-2.5 text-left">
                      <span className="flex items-center gap-2.5">
                        <span className="w-5 flex-none text-right text-[13px] text-content-secondary">{r.no}</span>
                        <span className={r.muted ? 'text-content-secondary' : ''}>{r.name}</span>
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-1.5 py-1 md:px-2.5 text-right">{quantityText(r.p)}</td>
                    <td className="whitespace-nowrap px-1.5 py-1 md:px-2.5 text-right">{periodYen(r.p.amount)}</td>
                    <td className="px-1.5 py-1 md:px-2.5 text-left">
                      <span className="flex items-center gap-2">
                        <span className="hidden h-2 min-w-0 flex-1 overflow-hidden rounded bg-surface-alt sm:block">
                          <span className={`block h-full rounded ${r.muted ? 'bg-[#c7c7cc] dark:bg-[#636366]' : 'bg-[#0071e3]'}`} style={{ width: `${Math.min(100, share)}%` }} />
                        </span>
                        <span className="w-12 flex-none text-right text-sm">{share.toFixed(1)}%</span>
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
    </section>
  );
}

function CustomerRanking({ s }: { s: PurchasePeriodSummary }) {
  const { t } = useI18n();
  return (
    <section className={`${card} overflow-x-auto px-3 py-4 md:px-6 md:py-5`} data-testid="cash-period-customers">
      <h2 className="mb-3 flex items-baseline gap-3 text-lg font-bold text-content">
        {t('cashPeriod.customers.title')}<small className="text-sm font-normal text-content-secondary">{t('cashPeriod.customers.hint')}</small>
      </h2>
      {s.topCustomers.length === 0
        ? <p className="py-6 text-center text-content-secondary">{t('cashPeriod.empty')}</p>
        : (
          <table className="w-full border-collapse text-[13px] md:text-[15px]">
            <thead>
              <tr className="border-b border-line text-[13px] text-content-secondary">
                <th className="px-1.5 py-1.5 md:px-2.5 text-left font-semibold">{t('cashPeriod.customers.col.name')}</th>
                <th className="px-1.5 py-1.5 md:px-2.5 text-right font-semibold">{t('cashPeriod.customers.col.slips')}</th>
                <th className="px-1.5 py-1.5 md:px-2.5 text-right font-semibold">{t('cashPeriod.customers.col.amount')}</th>
              </tr>
            </thead>
            <tbody>
              {s.topCustomers.map((c, i) => (
                <tr key={`${c.customerId ?? 'n'}-${c.name ?? ''}-${i}`} className="border-b border-line/50 text-content" data-testid="cash-period-customer">
                  <td className="px-1.5 py-1 md:px-2.5 text-left">
                    <span className="flex items-center gap-2.5">
                      <span className="w-5 flex-none text-right text-[13px] text-content-secondary">{i + 1}</span>
                      <span className="min-w-0 max-w-[9rem] truncate md:max-w-none">{c.name || t('cashPeriod.customers.noName')}</span>
                      {c.newCustomer && (
                        <span className="flex-none rounded-full border border-[#9cc3f5] px-1.5 text-[11px] font-bold text-[#0071e3] dark:text-[#64a8f5]" data-testid="cash-period-new-tag">
                          {t('cashPeriod.customers.newTag')}
                        </span>
                      )}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-1.5 py-1 md:px-2.5 text-right">{t('cashPeriod.customers.slipsN', { n: num(c.slipCount) })}</td>
                  <td className="whitespace-nowrap px-1.5 py-1 md:px-2.5 text-right">{periodYen(c.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
    </section>
  );
}

/** 本物と同じ形の骨架（最高指示 120 ④）: 大数字の札・4 つの KPI・柱・表 2 枚 */
function PeriodSkeleton() {
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="grid min-w-0 gap-3 xl:grid-cols-[1.25fr_1fr]">
        <div className={`${card} flex flex-col gap-3 px-5 py-5 md:px-7 md:py-6`}>
          <Skeleton className="h-5 w-52" />
          <Skeleton className="h-16 w-full max-w-[520px]" />
          <Skeleton className="h-6 w-full max-w-[640px]" />
          <Skeleton className="h-2.5 w-full rounded-full" />
          <Skeleton className="h-7 w-80 max-w-full rounded-full" />
          <div className="min-h-[28px]" />
        </div>
        <div className={`${card} grid grid-cols-2`}>
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="flex flex-col gap-2 px-4 py-4 md:px-6 md:py-5">
              <Skeleton className="h-4 w-24" /><Skeleton className="h-10 w-40 max-w-full" /><Skeleton className="h-4 w-32" />
            </div>
          ))}
        </div>
      </div>
      <div className={`${card} px-4 py-4 md:px-6 md:py-5`}><Skeleton className="mb-3 h-6 w-48" /><Skeleton className="h-[210px] w-full" /></div>
      <div className="grid min-w-0 gap-3 xl:grid-cols-2">
        {[0, 1].map(i => (
          <div key={i} className={`${card} flex flex-col gap-2 px-4 py-4 md:px-6 md:py-5`}>
            <Skeleton className="h-6 w-48" />
            {Array.from({ length: 10 }, (_, r) => <Skeleton key={r} className="h-7 w-full" />)}
          </div>
        ))}
      </div>
    </div>
  );
}
