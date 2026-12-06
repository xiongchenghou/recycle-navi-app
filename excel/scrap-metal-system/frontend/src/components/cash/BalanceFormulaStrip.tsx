import type { DailyCashSummary } from '../../types';
import type { BalanceStrip } from '../../utils/cashBalanceStrip';
import { useI18n } from '../../i18n/useI18n';
import { cashFormulaTerms } from '../../utils/cashFormulaTerms';

/**
 * 理論残高の式の帯 — KPI 4 枚の置き換え。
 * 設計: docs/DESIGN-cash-page-redesign.md §1-1
 *
 *   繰越 ＋ 補充 − 現金伝票 ＝ 右端の結論
 *
 * 費用は出さない — 経費は小口現金（専用の財布）から出るので、この式に居ること自体が
 * 間違いだった（大王の運用定義 2026-08-07）。買掛金現金はゼロの日が常態なので、
 * 発生した日にだけ第4項として現れる。
 *
 * 不変条件: expectedRemaining は常に出す。繰越の鎖が無い日はその数字を
 * 「残高」と呼ばず「本日の現金の動き（増減）」と呼ぶ（口径・式・API は不変）。
 */

const fmtYen = (n: number) => `${n < 0 ? '-' : ''}¥${Math.abs(Math.round(n)).toLocaleString('ja-JP')}`;

const fmtDateShort = (iso: string) => {
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getMonth() + 1}/${d.getDate()}`;
};

const fmtTimeShort = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

interface CellDef {
  op: string | null;
  label: string;
  amount: number;
  sub: string | null;
  subTone?: 'warn' | 'normal';
  action?: { label: string; onClick: () => void } | null;
  amber?: boolean;
  amberNote?: string | null;
}

export default function BalanceFormulaStrip({
  summary,
  strip,
  onGo,
  showOperationalCashActions = true,
}: {
  summary: DailyCashSummary;
  strip: BalanceStrip;
  onGo: (target: 'deposit' | 'settlement') => void;
  /**
   * 旧現金運用への書込み導線を出すか。既定 true で /cash の従来動作を保つ。
   * /ledger は帳簿の読取画面なので false にし、式と数字だけを残す。
   */
  showOperationalCashActions?: boolean;
}) {
  const { t } = useI18n();
  // 現金口径は共有関数 1 本（日結の式の項と二重実装しない・SPEC §8-C）。新式の日は実付額と、買掛の現金支払を項に出さない扱いもここ
  const { cashSlipPayments, nonCashSlipPayments, cashPayablePayments, deposits, showPayableTerm } =
    cashFormulaTerms(summary, strip);

  const isRange = strip.kind === 'range';
  const tracked = strip.kind === 'tracked' ? strip : null;
  const noBaseline = strip.kind === 'no-baseline' ? strip : null;

  const opening = tracked ? tracked.opening : 0;

  const cells: CellDef[] = [
    {
      op: null,
      label: t('ledgerTab.balanceStrip.carryLabel'),
      amount: opening,
      sub: isRange
        ? t('ledgerTab.balanceStrip.notInRangeTotal')
        : tracked
          ? tracked.carryDate
            ? t('ledgerTab.balanceStrip.measuredOn', { date: fmtDateShort(tracked.carryDate) })
            : t('ledgerTab.balanceStrip.carryDateUnknown')
          : t('ledgerTab.balanceStrip.noMeasuredRecord'),
      amber: !!tracked && tracked.carry !== 'ok',
      amberNote: tracked && tracked.carry === 'gapped' && summary.prevCloseWarning
        ? summary.prevCloseWarning
        : tracked && tracked.carry === 'unknown-date'
          ? t('ledgerTab.balanceStrip.cannotReadCarryCloseDate')
          : null,
    },
    {
      op: '＋',
      label: t('ledgerTab.balanceStrip.refillLabel'),
      amount: deposits,
      sub: deposits === 0 && !isRange ? t('ledgerTab.balanceStrip.zeroCount') : null,
      subTone: deposits === 0 && !isRange ? 'warn' : 'normal',
      action: showOperationalCashActions && !isRange
        ? { label: t('ledgerTab.balanceStrip.addRefillCta'), onClick: () => onGo('deposit') }
        : null,
    },
    {
      op: '−',
      label: t('ledgerTab.balanceStrip.cashSlipLabel'),
      amount: cashSlipPayments,
      sub: `${t('ledgerTab.balanceStrip.countUnit', { n: summary.ledgerCount ?? 0 })}${nonCashSlipPayments > 0 ? t('ledgerTab.balanceStrip.nonCashSuffix', { amount: fmtYen(nonCashSlipPayments) }) : ''}`,
    },
    // 買掛金現金はゼロが常態（仕入はほぼ全部その場現金）。ゼロの箱を常設すると
    // 「これは何だろう」を毎日読ませることになるので、発生した日にだけ式に現れる
    ...(showPayableTerm ? [{
      op: '−',
      label: t('ledgerTab.balanceStrip.payableCashLabel'),
      amount: cashPayablePayments,
      sub: t('ledgerTab.balanceStrip.payableCashSub'),
    } satisfies CellDef] : []),
  ];

  return (
    <div className="rounded-xl border border-line bg-surface-card p-4">
      {/* ── 式の 5 項 ── */}
      <div className={`grid grid-cols-2 gap-2 ${cells.length === 4 ? "md:grid-cols-4" : "md:grid-cols-3"}`}>
        {cells.map((c) => (
          <div key={c.label} className="flex items-stretch gap-1 min-w-0">
            {c.op && (
              <span className="self-center text-sm font-bold text-content-tertiary shrink-0">{c.op}</span>
            )}
            <div
              className={`flex-1 min-w-0 rounded-lg border px-2.5 py-2 ${
                c.amber ? 'accent-amber-border accent-amber-bg' : 'border-line bg-surface-alt'
              }`}
            >
              <div className="flex items-center gap-1">
                <span className="text-[10px] font-semibold text-content-secondary tracking-wider whitespace-nowrap">
                  {c.label}
                </span>
                {c.action && (
                  <button
                    type="button"
                    onClick={c.action.onClick}
                    title={c.action.label}
                    className="ml-auto flex min-h-touch shrink-0 items-center justify-center rounded-md border border-line bg-surface-card px-2 text-[10px]
                      font-bold leading-none text-content-secondary transition-colors hover:bg-surface-hover hover:text-content md:min-h-6"
                  >
                    {t('ledgerTab.balanceStrip.addButtonLabel')}
                  </button>
                )}
              </div>
              <div className={`text-sm font-bold tabular-nums truncate ${c.amber ? 'accent-amber' : 'text-content'}`}>
                {fmtYen(c.amount)}{c.amber ? t('ledgerTab.balanceStrip.needsConfirmSuffix') : ''}
              </div>
              {c.sub && (
                <div className={`text-[10px] leading-snug ${c.subTone === 'warn' ? 'accent-amber font-semibold' : 'text-content-tertiary'}`}>
                  {c.sub}{c.subTone === 'warn' ? t('ledgerTab.balanceStrip.needsConfirmSuffix') : ''}
                </div>
              )}
              {c.amberNote && (
                <div className="text-[10px] leading-snug accent-amber">{c.amberNote}</div>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* ── 右端の結論 — 呼び名は strip.kind だけが決める ── */}
      <div className="mt-3 pt-3 border-t border-line flex flex-wrap items-center gap-x-4 gap-y-1">
        {isRange && (
          <>
            <span className="text-sm font-semibold text-content">{t('ledgerTab.balanceStrip.periodNetChangeLabel')}</span>
            <span className="ml-auto text-xl font-bold tabular-nums accent-purple">
              {fmtYen(strip.kind === 'range' ? strip.net : 0)}
            </span>
          </>
        )}
        {tracked && (
          <>
            <span className="text-sm font-semibold text-content">{t('ledgerTab.balanceStrip.shouldHaveLabel')}</span>
            <span className="text-[11px] text-content-tertiary">
              {tracked.carryDate
                ? t('ledgerTab.balanceStrip.trackingFromLabel', { date: fmtDateShort(tracked.carryDate), amount: fmtYen(tracked.opening) })
                : t('ledgerTab.balanceStrip.trackingUnknownDate')}
            </span>
            <span
              className={`ml-auto text-xl font-bold tabular-nums ${
                tracked.expected < 0 ? 'accent-red' : 'accent-purple'
              }`}
            >
              {fmtYen(tracked.expected)}
            </span>
          </>
        )}
        {noBaseline && (
          <div className="w-full">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="text-sm font-semibold text-content">{t('ledgerTab.balanceStrip.todayMovementLabel')}</span>
              <span className="ml-auto text-xl font-bold tabular-nums text-content">
                {fmtYen(noBaseline.net)}
              </span>
            </div>
            {noBaseline.countedToday !== null ? (
              <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="text-sm font-semibold accent-green">{t('ledgerTab.balanceStrip.todayMeasuredLabel')}</span>
                {noBaseline.closedAt && (
                  <span className="text-[11px] text-content-tertiary">{fmtTimeShort(noBaseline.closedAt)}</span>
                )}
                <span className="ml-auto text-xl font-bold tabular-nums accent-green">
                  {fmtYen(noBaseline.countedToday)}
                </span>
                <p className="w-full text-[11px] leading-snug text-content-secondary">
                  {t('ledgerTab.balanceStrip.firstCountNotice')}
                </p>
              </div>
            ) : (
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                <p className="text-[11px] leading-snug text-content-secondary flex-1 min-w-[16rem]">
                  {t('ledgerTab.balanceStrip.noBaselineNotice')}
                </p>
                {showOperationalCashActions && (
                  <button
                    type="button"
                    onClick={() => onGo('settlement')}
                    className="shrink-0 text-xs font-semibold px-3 py-1.5 max-md:min-h-touch max-md:text-sm rounded-lg accent-purple accent-purple-bg
                      border accent-purple-border hover:opacity-80 transition-opacity"
                  >
                    {t('ledgerTab.balanceStrip.createBaselineCta')}
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
