import { useEffect, useRef, type ReactNode } from 'react';
import { useEnterToConfirm } from '../hooks/useEnterToConfirm';
import { useI18n } from '../i18n/useI18n';
import OffSlipChargeReminder, { offSlipPrimaryLabel } from './OffSlipChargeReminder';
import { offSlipDetail, offSlipHandOver } from '../utils/offSlipCharges';
import type { OffSlipChargeLine } from '../types';
import { cashHandOverFace, STAMP_DUTY_AMOUNT } from '../utils/slipCashAdjustments';
import { displayEntryPaymentMethod } from '../utils/entryPayment';
import { isSaleSlipType } from '../utils/slipActionOptions';
import type { TranslationKey } from '../i18n/types';

/**
 * 「印刷は成功しましたか？」の確認（開単画面・取引履歴の共通部品）。
 * 大王 2026-10-03「可以，批准」の承認図（A02）: 金額をいちばん大きく、再印刷・印刷成功・印刷せず閉じる は
 * 同寸の実色ボタン 3 つ（跳過は小さな下線リンクではなくボタン）。
 *
 * <p>🔴 見た目だけの部品。計算（印紙代・実際の渡す額）は `slipCashAdjustments` の既存関数をそのまま使い、
 * 3 つの操作の中身（失敗・成功・スキップ）と二重押し／遅延応答の保護は呼び出し側のハンドラが持つ（変えない）。
 * 紙の成功は支払済み・入金済みとは別の事実なので、画面にもそう書く。</p>
 */
const fmt = (n: number) => `¥${n.toLocaleString()}`;

export interface PrintResultDeduction {
  /** 呼び出し側が実際に持っている差し引き（例: ごみ処分費）。存在しなければ渡さない（捏造しない） */
  label: string;
  detail?: string;
  amount: number;
}

export interface PrintResultDialogProps {
  ariaLabel: string;
  title: string;
  slipType?: string | null;
  slipStatus?: string | null;
  slipNo?: number | string | null;
  customerName?: string | null;
  paymentMethod?: string | null;
  /** 続き伝票は束の合計（先頭の 1 枚だけではない） */
  totalAmount?: number | null;
  /** 1 枚だけのとき、販売の税抜・消費税の内訳（束のときは渡さない） */
  saleBreakdown?: { subtotal: number; tax: number } | null;
  /**
   * 販売の「入金待ち」を言ってよいときだけ 'WAITING'（呼び出し側が<b>未計上</b>と知っているとき）。
   * 既定は言わない: 画面はここで入金の実状態を知らず、計上済みの販売伝票を取引履歴から再印刷したときに
   * 「先方の振込待ち」と書くと、受け取り済みの金を追わせかねない（A 審 P1-2）。
   */
  saleCollection?: 'WAITING' | null;
  deductions?: PrintResultDeduction[];
  /**
   * 別収費用（ゴミ代など・裁定 138〔仮番〕）。伝票の合計には入らない。現金なら渡す現金から引き、
   * 現金以外なら客から現金で受け取る。赤い注意枠は開いた時から在る（裁定 111）。無ければ今までと同じ画面
   */
  offSlipCharges?: readonly OffSlipChargeLine[] | null;
  /**
   * 紙が出たか言い切れないとき（裁定 206〔仮番〕）: Enter で「印刷成功」にせず、釦を押してもらう。
   * 既定は false（普段の Enter 2 回で記入まで、は変えない）
   */
  requireClick?: boolean;
  /** 「代理が受け付けた」など、確認の前に出す 1 行 */
  statusLine?: ReactNode;
  labels: { retry: string; success: string; skip: string; browser?: string };
  onRetry: () => void;
  /** 代理で刷ったときだけ: 代理を使わずブラウザーで刷り直す（紙が出たか分からないとき人が選ぶ・2026-10-13） */
  onBrowserPrint?: () => void;
  onSuccess: () => void;
  onSkip: () => void;
  /** 下の注記（備考メモ等）。無ければ出さない */
  footnote?: ReactNode;
  /** 履歴ページ側は system-panel / system-action の見た目クラスを足す */
  panelClassName?: string;
  actionClassName?: string;
  /** true: 画面全体でなく本標签の内容区だけを覆う（開単画面。履歴ページは false＝従来どおり） */
  scoped?: boolean;
}

function PrinterIcon({ className = 'h-9 w-9' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className={className} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M6.72 13.83a42 42 0 0 1 10.56 0M6.72 13.83c-.5.07-1 .15-1.5.23A2.1 2.1 0 0 0 3.5 16.1v2.4a2.25 2.25 0 0 0 2.25 2.25H6m.72-6.92V5.5c0-.62.5-1.12 1.12-1.12h8.3c.62 0 1.12.5 1.12 1.12v8.33m0 0c.5.07 1 .15 1.5.23 .87.13 1.5.88 1.5 1.76v2.4a2.25 2.25 0 0 1-2.25 2.25H18m-12 0v-3.75h12v3.75m-12 0h12" />
    </svg>
  );
}
function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.6} className="h-6 w-6 shrink-0" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5" />
    </svg>
  );
}
const METHOD_KEYS: Record<string, TranslationKey> = {
  CASH: 'slip.payment.cash',
  MONTHLY: 'slip.payment.monthly',
  TRANSFER: 'slip.payment.transfer',
  PAY_LATER: 'slip.payment.payLater',
};

export default function PrintResultDialog(props: PrintResultDialogProps) {
  const { t } = useI18n();
  const {
    slipType, slipStatus, totalAmount, paymentMethod, deductions = [], saleBreakdown, saleCollection, labels,
  } = props;
  const isSale = isSaleSlipType(slipType);
  const total = totalAmount ?? 0;
  const handOver = isSale ? null : cashHandOverFace({ totalAmount, slipType, slipStatus, paymentMethod });
  const deductionSum = deductions.reduce((s, d) => s + d.amount, 0);
  const offSlip = isSale ? null : offSlipHandOver({ slipType, slipStatus, paymentMethod, offSlipCharges: props.offSlipCharges });
  // 現金の仕入: 渡す現金から引く。現金以外: 伝票は全額のまま（引かない・客から現金でいただく）
  const offSlipDeducted = offSlip && handOver && !offSlip.collectInCash ? offSlip.total : 0;
  const offSlipDetailText = offSlip ? offSlipDetail(props.offSlipCharges) : '';
  const method = isSale ? displayEntryPaymentMethod('SALE', undefined) : (paymentMethod || 'CASH');
  const methodLabel = METHOD_KEYS[method] ? t(METHOD_KEYS[method]) : method;
  const waiting = isSale && saleCollection === 'WAITING';

  /**
   * 販売＝橙、仕入＝緑（承認図）。最大字は承認色 #F47700 のまま（大王の承認図どおり。浅い地では 2.55:1 と低いが、
   * 大きな太字で読める前提を大王が承知の上で選んだ）。**小さな金額・小注記だけ**は浅い地で 4.5:1 を満たす濃い同系色。
   */
  const tone = isSale
    ? {
        panel: 'bg-[#FFF2E4] dark:bg-orange-950/40',
        hero: 'text-[#F47700] dark:text-orange-300',
        badge: 'border-[#F47700] text-[#C2410C] dark:border-orange-400 dark:text-orange-300',
        figure: 'text-[#C2410C] dark:text-orange-300',
      }
    : {
        panel: 'bg-[#EAFBF1] dark:bg-emerald-950/50',
        hero: 'text-[#079447] dark:text-emerald-300',
        badge: 'border-[#079447] text-[#047857] dark:border-emerald-400 dark:text-emerald-300',
        figure: 'text-[#047857] dark:text-emerald-300',
      };

  // 現金の仕入だけが「客へ渡す現金」。それ以外（月結・振込・後日払い・販売）は現金を渡す指示にしない
  const heroLabel = isSale
    ? t('printResult.heroLabel.sale')
    : handOver ? t('ledgerConfirm.payTitle') : t('printResult.heroLabel.purchaseTotal');
  const heroAmount = handOver ? handOver.pay - deductionSum - offSlipDeducted : total;
  const stampApplies = !!handOver?.stamp;
  // 引いて負になったら「お客様から ¥X いただく」（負号は出さない）
  const collectFromCustomer = offSlipDeducted > 0 && heroAmount < 0;
  const payLabel = collectFromCustomer
    ? t('offSlip.pay.collect', { amount: fmt(-heroAmount) })
    : offSlipDeducted > 0 ? t('offSlip.pay.print')
      : stampApplies ? t('printResult.stamp.payLabel') : heroLabel;
  // 方案 F: 渡す額が合計と違う（印紙・ゴミ・差し引き）現金の仕入だけ。数は上の heroAmount をそのまま使う
  const overpay = !handOver || heroAmount === handOver.total ? null
    : collectFromCustomer ? { kind: 'collect' as const, amount: -heroAmount }
      : { kind: 'give' as const, total: handOver.total, pay: heroAmount, diff: handOver.total - heroAmount };
  const offSlipFormula = offSlipDeducted > 0 ? ` − ${t('offSlip.row.print')} ${fmt(offSlipDeducted)}` : '';

  // Enter で「印刷成功」（大王 2026-10-22「打印成功后按回车就提交…再按回车就记入出纳账」）。
  // 次に開く出納帳／売鉄記録の確認も同じ Enter で確定できるので、回車 2 回で記入まで行ける
  const successRef = useRef<HTMLButtonElement>(null);
  const requireClick = !!props.requireClick;
  useEnterToConfirm({ onConfirm: props.onSuccess, busy: false, primaryRef: successRef, enabled: !requireClick });
  // 言い切れないときは焦点を窓そのものへ。釦に置くと Enter で押され、背後に残すと「印刷」を押し直して 2 枚出る
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (requireClick) panelRef.current?.focus({ preventScroll: true });
  }, [requireClick]);

  const btn = 'flex min-h-[56px] flex-1 items-center justify-center gap-2 rounded-xl px-3 py-3 text-xl font-bold leading-tight transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600';

  return (
    <div className={`${props.scoped ? 'absolute' : 'fixed'} inset-0 z-50 flex items-center justify-center bg-black/40 p-4 print:hidden`}>
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={props.ariaLabel}
        data-print-result-dialog
        data-kind={isSale ? 'SALE' : 'PURCHASE'}
        className={`${props.panelClassName ?? ''} max-h-[calc(100dvh-2rem)] w-[720px] max-w-full overflow-y-auto rounded-2xl bg-surface-card p-5 text-left shadow-2xl outline-none max-md:p-4`}
      >
        <div className="flex items-start gap-3">
          <PrinterIcon className="mt-0.5 h-10 w-10 shrink-0 text-content-secondary" />
          <div className="min-w-0">
            <h3 className="text-2xl font-bold leading-snug text-content max-md:text-xl">{props.title}</h3>
          </div>
        </div>

        <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line pt-3 text-sm text-content-secondary">
          <strong className="font-bold text-content">{t(isSale ? 'printResult.kind.sale' : 'printResult.kind.purchase')}</strong>
          {props.slipNo != null && props.slipNo !== '' && <span className="tabular-nums">{t('printResult.slipNo', { no: String(props.slipNo) })}</span>}
          {props.customerName && <span className="min-w-0 break-all">{props.customerName}</span>}
        </p>

        {props.statusLine && <div data-no-jump="replace" className="mt-2 text-sm text-content-secondary" role="status">{props.statusLine}</div>}

        <div data-testid="print-result-hero" className={`mt-3 rounded-2xl px-4 py-3 ${stampApplies ? 'bg-amber-50 dark:bg-amber-950/40' : tone.panel}`}>
          {stampApplies && <div className="text-base font-bold text-amber-900 dark:text-amber-200">{t('printResult.stamp.title')}</div>}
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="text-base font-bold text-content" data-testid="print-result-pay-label">{payLabel}</div>
            <span className={`rounded-lg border-2 px-3 py-0.5 text-sm font-bold ${tone.badge}`} data-testid="print-result-method">
              {waiting ? (
                <>
                  <span>{methodLabel}</span>
                  <span aria-hidden="true"> · </span>
                  <span>{t('printResult.state.waiting')}</span>
                </>
              ) : methodLabel}
            </span>
          </div>
          <div
            data-testid="print-result-amount"
            className={`mt-1 text-6xl font-extrabold leading-none tabular-nums max-md:text-5xl ${tone.hero}`}
          >
            {fmt(Math.abs(heroAmount))}
          </div>
          {stampApplies && handOver && (
            <p className="mt-2 text-base font-bold tabular-nums text-content" data-testid="print-result-formula">
              {fmt(handOver.total)}
              {deductions.map((d) => ` − ${fmt(d.amount)}`).join('')}
              {` − ${fmt(STAMP_DUTY_AMOUNT)}`}{offSlipFormula}{!collectFromCustomer && <> = {fmt(heroAmount)}</>}
            </p>
          )}
          {stampApplies && offSlipDeducted > 0 && (
            <p className="mt-1 text-base font-bold tabular-nums text-purple-700 dark:text-purple-300" data-testid="print-result-off-slip">
              {t('offSlip.row.print')}{offSlipDetailText && `（${offSlipDetailText}）`} − {fmt(offSlipDeducted)}
            </p>
          )}
        </div>

        {!stampApplies && <dl className="mt-3 divide-y divide-line text-base">
          {isSale ? (
            <>
              {saleBreakdown && (
                <>
                  <div className="flex items-center justify-between py-2"><dt>{t('printResult.row.subtotal')}</dt><dd className={`font-bold tabular-nums ${tone.figure}`}>{fmt(saleBreakdown.subtotal)}</dd></div>
                  <div className="flex items-center justify-between py-2"><dt>{t('printResult.row.tax')}</dt><dd className={`font-bold tabular-nums ${tone.figure}`}>{fmt(saleBreakdown.tax)}</dd></div>
                </>
              )}
              {waiting && (
                <div className="flex items-center justify-between py-2">
                  <dt>{t('printResult.row.collection')}</dt>
                  <dd className={`font-bold ${tone.figure}`} data-testid="print-result-collection">{t('printResult.state.waitingTransfer')}</dd>
                </div>
              )}
            </>
          ) : handOver ? (
            <>
              <div className="flex items-center justify-between py-2"><dt>{t('printResult.row.total')}</dt><dd className="font-bold tabular-nums text-blue-700 dark:text-blue-300">{fmt(handOver.total)}</dd></div>
              {deductions.map((d, i) => (
                <div key={i} className="flex items-center justify-between py-2">
                  <dt>{d.label}{d.detail && <span className="block text-xs text-content-secondary">{d.detail}</span>}</dt>
                  <dd className="font-bold tabular-nums text-[#C2410C] dark:text-orange-300">− {fmt(d.amount)}</dd>
                </div>
              ))}
              {stampApplies && (
                <div className="flex items-center justify-between py-2"><dt>{t('printResult.row.stamp')}</dt><dd className="font-bold tabular-nums text-[#C2410C] dark:text-orange-300">− {fmt(STAMP_DUTY_AMOUNT)}</dd></div>
              )}
              {offSlipDeducted > 0 && (
                <div className="flex items-center justify-between py-2" data-testid="print-result-off-slip">
                  <dt>{t('offSlip.row.print')}{offSlipDetailText && <span className="block text-xs text-content-secondary">{offSlipDetailText}</span>}</dt>
                  <dd className="font-bold tabular-nums text-purple-700 dark:text-purple-300">− {fmt(offSlipDeducted)}</dd>
                </div>
              )}
            </>
          ) : offSlip?.collectInCash ? (
            <div className="flex items-center justify-between py-2" data-testid="print-result-off-slip">
              <dt>{t('offSlip.row.collectCash')}{offSlipDetailText && <span className="block text-xs text-content-secondary">{offSlipDetailText}</span>}</dt>
              <dd className="font-bold tabular-nums text-purple-700 dark:text-purple-300">{fmt(offSlip.total)}</dd>
            </div>
          ) : null}
        </dl>}
        {!isSale && handOver && !stampApplies && (deductions.length > 0 || offSlipDeducted > 0) && (
          <p className="mt-1 text-center text-base font-bold tabular-nums text-content" data-testid="print-result-formula">
            {fmt(handOver.total)}
            {deductions.map((d) => ` − ${fmt(d.amount)}`).join('')}
            {offSlipFormula}
            {!collectFromCustomer && <> = {fmt(heroAmount)}</>}
          </p>
        )}
        {isSale && <p data-no-jump="initial" className="mt-2 text-sm text-content-secondary" data-testid="print-result-sale-note">ⓘ {t('printResult.saleNote')}</p>}

        {/* 月結・振込の 5 万円以上でも印紙代は言わない（大王 10-31「只有现金才提」）—— 以前ここにあった赤枠は撤去 */}

        {offSlip && <div className="mt-3"><OffSlipChargeReminder face={offSlip} /></div>}

        {/* 方案 F（裁定 182〔仮番〕・大王 11-02「C＋F」）: 差し引きのある現金の仕入だけ。合計を渡してしまっても客が柜台に居るうちに取り返す。
            窓を開いた時から在り、その後は出入りしない。2 つの釦はどちらも元の「印刷成功」へ（手順を増やさない） */}
        {overpay && (
          <div data-no-jump="initial" data-testid="print-result-overpay"
            className="mt-3 rounded-xl border-2 border-[#C9342B] bg-[#FDECEA] px-4 py-3 text-base font-bold text-[#1D1D1F] dark:border-red-400 dark:bg-red-950/40 dark:text-content">
            {overpay.kind === 'collect' ? t('printResult.overpay.collect', { amount: fmt(overpay.amount) }) : (
              <>
                {t('printResult.overpay.text', { total: fmt(overpay.total), diff: fmt(overpay.diff) })}
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" onClick={props.onSuccess}
                    className={`${props.actionClassName ?? ''} min-h-[44px] rounded-lg border-2 border-line bg-surface-card px-3 text-base font-bold text-content hover:bg-surface-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600`}>
                    {t('printResult.overpay.gaveRight', { amount: fmt(overpay.pay) })}
                  </button>
                  <button type="button" onClick={props.onSuccess}
                    className={`${props.actionClassName ?? ''} min-h-[44px] rounded-lg border-2 border-line bg-surface-card px-3 text-base font-bold text-content hover:bg-surface-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600`}>
                    {t('printResult.overpay.gaveTotal', { total: fmt(overpay.total), diff: fmt(overpay.diff) })}
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        <div className="mt-4 flex flex-col gap-3" role="group">
          <button type="button" data-testid="print-result-success" ref={successRef} onClick={props.onSuccess}
            className={`${btn} ${props.actionClassName ?? ''} min-h-[64px] bg-[#079B4E] text-2xl text-white shadow-[0_0_0_3px_rgba(7,155,78,0.35)] hover:bg-[#068443]`}>
            <CheckIcon />{offSlipPrimaryLabel(offSlip, labels.success, t)}
          </button>
          <button type="button" data-testid="print-result-retry" onClick={props.onRetry}
            className={`${btn} ${props.actionClassName ?? ''} border-2 border-line bg-transparent text-content hover:bg-surface-hover`}>
            <PrinterIcon className="h-6 w-6 shrink-0" />{labels.retry}
          </button>
          {props.onBrowserPrint && labels.browser && (
            <button type="button" data-testid="print-result-browser" onClick={props.onBrowserPrint}
              className={`${btn} ${props.actionClassName ?? ''} border-2 border-line bg-transparent text-content hover:bg-surface-hover`}>
              <PrinterIcon className="h-6 w-6 shrink-0" />{labels.browser}
            </button>
          )}
        </div>
        <button type="button" data-testid="print-result-skip" onClick={props.onSkip}
          className={`${props.actionClassName ?? ''} mt-4 inline-flex min-h-touch items-center px-1 text-base text-content-secondary underline hover:text-content focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600`}>
          {labels.skip}
        </button>
        <p className="mt-2 text-sm text-content-secondary" data-testid="print-result-footer">
          {t(isSale ? (waiting ? 'printResult.footer.sale' : 'printResult.footer.saleNeutral') : 'printResult.footer.purchase')}
        </p>
        {props.footnote && <div data-no-jump="initial" className="mt-1 text-sm text-content-secondary" data-testid="print-result-footnote">{props.footnote}</div>}
      </div>
    </div>
  );
}
