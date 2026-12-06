/**
 * 売鉄記録 v7 第 2 便: 入金（抽屉の ③・買主ごとの札・締め/支払の条件）。
 *
 * <p>入金は「選んだ伝票へ、渡した順に充てる」（後端 `POST /sales-records/inspection/payments`）。
 * 取消は既存の入金の取消（`POST /payments/{id}/void`）と同じ道。判断は {@link ../../utils/saleLedger} の純関数が持つ。
 * どの欄・札も幅と高さが決まっていて、状態が変わっても隣を動かさない（裁定 111）。</p>
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '../../api/client';
import { salesInspectionApi, type InspectionBuyerTerms, type PaymentMethodCode, type ReallocInfo } from '../../api/salesRecords';
import type { TranslationKey } from '../../i18n/types';
import { useI18n } from '../../i18n/useI18n';
import { useLayer } from '../../hooks/useLayer';
import { isTopLayer } from '../../utils/layerStack';
import { formatYen } from '../../utils/money';
import { buyerPaymentBlocked, shortChoiceIn, shortFeeToSend, shortfallOf, type ShortChoice, type ShortChoiceKind } from '../../utils/salePayment';
import { reallocBlockKey, reallocChoice, reallocGroups, reallocSides } from '../../utils/salePaymentRealloc';
import { newClientRequestId } from '../../utils/tempSlip';
import { buyerTendencyLines, type BuyerTendencyLoad } from '../../utils/saleDeductionTendency';
import { jstToday } from '../../utils/transitionalDeduction';
import {
  allocationPreview, canRecordPayment, overdueWordsKey, payButtonFace, payableRows, spreadGroupCount, termsUnsetKey,
  type BuyerSummary, type LedgerRow, type PaySync, type PaymentSpread, type TermsUnsetKey,
} from '../../utils/saleLedger';
import DateField from '../ui/DateField';
import Modal from '../ui/Modal';
import Segmented from '../ui/Segmented';

const btn = 'inline-flex min-h-[32px] items-center justify-center whitespace-nowrap rounded-md border px-2 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-40';
const PAY_BTN_PRIMARY = 'border-blue-600 bg-blue-600 text-white';
const PAY_BTN_WARN = 'border-amber-600 text-amber-800 dark:text-amber-300';
const METHODS: readonly PaymentMethodCode[] = ['BANK_TRANSFER', 'CASH', 'CHECK', 'OFFSET'];
/** 抽屉の上に開く窓の層（抽屉の Escape がこの窓ごと閉じないように） */
const PAY_DIALOG_LAYER = 'sales-ledger-pay-dialog';

/** 締め・支払の一文。両方空なら「未設定」（仮に置いている期日は unsetKey が言う＝utils/saleLedger の termsUnsetKey） */
export function termsLabel(t: ReturnType<typeof useI18n>['t'], terms: InspectionBuyerTerms | undefined, unsetKey: TermsUnsetKey = 'saleLedger.pay.termsUnset'): string {
  if (!terms || terms.closingDay == null || terms.paymentDay == null) return t(unsetKey);
  const day = (d: number) => (d >= 31 ? t('saleLedger.pay.monthEnd') : t('saleLedger.pay.day', { day: d }));
  return t('saleLedger.pay.terms', { closing: day(terms.closingDay), payment: day(terms.paymentDay) });
}

const methodKey = (m: string | null): TranslationKey =>
  (`saleLedger.pay.method.${METHODS.includes(m as PaymentMethodCode) ? m : 'OTHER'}`) as TranslationKey;

/** 買主を間違えて取り消した入金の額・日・方法（正しい買主の入金欄へ持っていく・線主 11-16。組は人が選ぶ） */
export interface PaymentCarry { fromCustomerId: number; amount: number; paymentDate: string; method: PaymentMethodCode }

/** 後端の方法の字を入金欄の 4 つへ（知らない方法は振込） */
export const carryMethod = (m: string | null): PaymentMethodCode => (METHODS.includes(m as PaymentMethodCode) ? m as PaymentMethodCode : 'BANK_TRANSFER');

/** 入金額の欄の字を読む（「,」「¥」・全角は落とす）。読めなければ null */
function parseYen(text: string): number | null {
  const s = text.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/[,，¥￥\s]/g, '');
  if (!/^\d+$/.test(s)) return null;
  const v = Number(s);
  return Number.isSafeInteger(v) ? v : null;
}

/** 入金の入力（額・日・方法）。抽屉の ③ と買主の窓の両方で使う */
function PaymentInputs({ amount, onAmount, date, onDate, onDateError, method, onMethod, idPrefix, disabled }: {
  amount: string; onAmount: (v: string) => void; date: string; onDate: (v: string) => void; onDateError: (message: string) => void;
  method: PaymentMethodCode; onMethod: (m: PaymentMethodCode) => void; idPrefix: string; disabled?: boolean;
}) {
  const { t } = useI18n();
  const bad = amount.trim() !== '' && parseYen(amount) == null;
  return <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
    <label className="flex flex-col gap-0.5 text-xs text-content-secondary" htmlFor={`${idPrefix}-amount`}>{t('saleLedger.pay.amount')}
      <input id={`${idPrefix}-amount`} data-testid={`${idPrefix}-amount`} inputMode="numeric" disabled={disabled} value={amount}
        onChange={e => onAmount(e.target.value)} title={bad ? t('salesInspection.badNumber') : undefined}
        className={`h-9 w-36 rounded border bg-surface-input px-2 text-right text-base tabular-nums text-content focus:border-blue-600 focus:outline-none ${bad ? 'border-red-600' : 'border-line'}`} />
    </label>
    <div className="flex flex-col gap-0.5 text-xs text-content-secondary">{t('saleLedger.pay.date')}
      <DateField size="m" className="w-[10.5rem]" ariaLabel={t('saleLedger.pay.date')} value={date} max={jstToday()} disabled={disabled} onChange={onDate} onErrorChange={onDateError} />
    </div>
    <div className="flex flex-col gap-0.5 text-xs text-content-secondary">{t('saleLedger.pay.methodLabel')}
      <Segmented value={method} onChange={onMethod} ariaLabel={t('saleLedger.pay.methodLabel')} disabled={disabled}
        options={METHODS.map(m => ({ value: m, label: t(methodKey(m)) }))} />
    </div>
  </div>;
}

/** 快捷键「差額を手数料で締める／未収で残す」の入口（抽屉の ③ と買主の窓がそれぞれ置く） */
export type ShortChoiceRef = React.MutableRefObject<((kind: ShortChoiceKind) => void) | null>;

/**
 * 少なく入った差額の 2 釦（裁定 261③）。どちらも押されていなければ送れない（既定なし・勝手に締めない）。
 * 一言の席（h-8 以下）と同じ所へ差し替えて出す（行を足さない・111）。手数料は 1 組ずつ —— feeAllowed=false の間は
 * 押せない釦を置かず、手数料の釦の席で「なぜ・どうすれば締められるか」を 2 行まで言う（線主 11-13）
 */
function ShortChoiceButtons({ shortfall, chosen, feeAllowed, onChoose, idPrefix, disabled }: {
  shortfall: number; chosen: ShortChoiceKind | null; feeAllowed: boolean; onChoose: (kind: ShortChoiceKind) => void; idPrefix: string; disabled?: boolean;
}) {
  const { t } = useI18n();
  const yen = formatYen(shortfall);
  const ask = t('saleLedger.pay.shortAsk', { yen });
  const face = (on: boolean) => (on ? 'border-blue-600 bg-blue-600 text-white' : 'border-amber-600 bg-surface-card text-content');
  const feeLabel = t('saleLedger.pay.shortFee', { yen });
  const why = t('saleLedger.pay.shortFeeOneGroup');
  return <div role="group" aria-label={ask} title={ask} data-testid={`${idPrefix}-short`} className="flex h-8 min-w-0 flex-1 items-center gap-2">
    {feeAllowed
      ? <button type="button" data-testid={`${idPrefix}-short-fee`} aria-pressed={chosen === 'fee'} disabled={disabled} title={feeLabel}
          onClick={() => onChoose('fee')} className={`${btn} min-w-0 flex-1 overflow-hidden ${face(chosen === 'fee')}`}><span className="truncate">{feeLabel}</span></button>
      : <p data-testid={`${idPrefix}-short-fee-why`} title={why} className="line-clamp-2 min-w-0 flex-[2] text-xs leading-4 text-content-secondary">{why}</p>}
    <button type="button" data-testid={`${idPrefix}-short-keep`} aria-pressed={chosen === 'keep'} disabled={disabled} title={t('saleLedger.pay.shortKeep', { yen })}
      onClick={() => onChoose('keep')} className={`${btn} min-w-0 flex-1 overflow-hidden ${face(chosen === 'keep')}`}><span className="truncate">{t('saleLedger.pay.shortKeep', { yen })}</span></button>
  </div>;
}

/** 「もう一度で取消」を待っている間の層（Escape はこれを先に解く） */
const VOID_ARMED_LAYER = 'sales-ledger-void-armed';

/** ③ 確定と入金（抽屉の中） */
export function LedgerPaymentSection({ row, terms, beforeSend, onDone, onEditTerms, focusRef, shortRef, spreadOf, sync, onSending, onResync, requestKeyOf, onRealloc, carry }: {
  row: LedgerRow;
  /** 入金 1 本の「充て先を直す」窓を開く（無ければ釦を置かない） */
  onRealloc?: (paymentId: number) => void;
  /** 買主を間違えて取り消した入金（この組の買主と違う時だけ宿主が渡す）。額・日・方法を最初から入れておく */
  carry?: PaymentCarry;
  terms: InspectionBuyerTerms | undefined;
  /** 送る前に、選んだ伝票の保存を出し切る。false＝まだ保存できていない伝票がある／いま保存して残が変わった（送らない・宿主が理由を知らせる） */
  beforeSend: (slipIds: number[], mode?: 'pay' | 'void') => Promise<boolean>;
  /** 入金 1 本がどの組へいくら充たっているか（取消の前に並べて見せる）。無ければこの組の分だけで判断する */
  spreadOf?: (paymentId: number) => PaymentSpread;
  /** 入金・取消の後。売掛金の欄を取り直し終わるまで待てる（取り直す前に釦を戻すと、同じ額でもう一度押せてしまう） */
  onDone: () => Promise<unknown>;
  /** 宿主が持つその買主の入金の錠（買主カードと共通）。送っている／残を読み直している間は押させない（Codex P1・抽屉を開き直しても残る） */
  sync?: BuyerSync;
  /** 送り始め（true）と、送れずに終わった（false・失敗なら error 付き）を宿主へ */
  onSending?: (on: boolean, error?: unknown) => void;
  /** 宿主が買主ごとに持つ請求の鍵（立ったか分からない失敗の後も同じ鍵で送り直す・Codex P1 #1550）。無ければ窓ごとの鍵 */
  requestKeyOf?: () => string;
  onResync?: () => void;
  onEditTerms: () => void;
  /** 快捷键「入金を記録」でカーソルを置く所 */
  focusRef?: React.MutableRefObject<(() => void) | null>;
  /** 快捷键「差額を手数料で締める／未収で残す」（261③） */
  shortRef?: ShortChoiceRef;
}) {
  const { t } = useI18n();
  const settled = row.state === 'done' || row.state === 'locked';
  const can = canRecordPayment(row) && row.customerId != null;
  const openTotal = row.openSlips.reduce((a, s) => a + s.rest, 0);
  // 既定は残の全部（旧い記録なしの組も、充てられる残の全部）。入金の後は宿主が key を変えて作り直す
  const [amount, setAmount] = useState(() => (carry ? String(carry.amount) : openTotal > 0 ? String(openTotal) : ''));
  const touched = useRef(carry != null);
  // 訂正・売上計入で残が変わったら、まだ額を打っていなければ新しい残に合わせる（古い額のまま送って 400 にしない）
  useEffect(() => { if (!touched.current) setAmount(openTotal > 0 ? String(openTotal) : ''); }, [openTotal]);
  const [date, setDate] = useState(() => carry?.paymentDate ?? jstToday());
  const [dateErr, setDateErr] = useState('');
  const [method, setMethod] = useState<PaymentMethodCode>(carry?.method ?? 'BANK_TRANSFER');
  const [sending, setSending] = useState(false);
  // 連打の守り。state は次の描画まで古いので、続けて 2 回押すと 2 回とも通って入金が 2 本立つ（後端は冪等でない・A 11-11）
  const sendingRef = useRef(false);
  // 請求の鍵: この窓を開いた間は同じ鍵（通信が切れて押し直しても後端は 1 本しか入金しない）・入金が通ったら作り直す
  const requestKey = useRef(newClientRequestId());
  const [armedVoid, setArmedVoid] = useState<number | null>(null);
  const value = parseYen(amount);
  const over = value != null && value > openTotal;
  // 少なく入った差額の扱い（261③）。抽屉は 1 組なので手数料はいつでも選べる。額を打ち直して差額が変われば選び直し
  const shortfall = can ? shortfallOf(value, openTotal) : 0;
  const [shortChoice, setShortChoice] = useState<ShortChoice | null>(null);
  const chosen = shortChoiceIn(shortChoice, shortfall, true);
  useEffect(() => {
    if (!shortRef) return undefined;
    shortRef.current = kind => { if (shortfall > 0) setShortChoice({ kind, diff: shortfall }); };
    return () => { shortRef.current = null; };
  }, [shortRef, shortfall]);
  // 取り消すのは入金 1 本まるごと。ほかの仕切にも充てた入金なら、押す前にそれを言う（同じ席の差し替え・111）
  const armedPay = armedVoid == null ? null : row.payments.find(p => p.paymentId === armedVoid) ?? null;
  const armedNote = armedPay && armedPay.allocated !== armedPay.amount ? t('saleLedger.pay.voidWide', { yen: formatYen(armedPay.amount) }) : '';
  // 連帯する組と額（線主 11-11: 取消はまるごと・押す前に日付・買主・額で言う）。浮き層に出す（下を動かさない・111）
  const spread = armedNote && spreadOf && armedPay ? spreadOf(armedPay.paymentId) : null;
  // 「もう一度で取消」を待つ間は 1 枚の層。Escape はまずこれだけを解き、抽屉は閉じない（線主 11-11 ⑤）
  useLayer(VOID_ARMED_LAYER, armedVoid != null);
  useEffect(() => {
    if (armedVoid == null) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || !isTopLayer(VOID_ARMED_LAYER)) return;
      setArmedVoid(null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [armedVoid]);
  // 浮き層は下へ出す。抽屉の一番下の行で下に入りきらなければ上へ（滚动框に切られて見えない取消を押させない・線主 11-11 ①）
  const spreadRef = useRef<HTMLDivElement>(null);
  const [spreadUp, setSpreadUp] = useState(false);
  const spreadShown = spread != null;
  useLayoutEffect(() => {
    const el = spreadRef.current;
    const li = el?.parentElement;
    if (!el || !li) { setSpreadUp(false); return; }
    let box: HTMLElement | null = li.parentElement;
    while (box && !/(auto|scroll)/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
    const lim = box ? box.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
    const h = el.getBoundingClientRect().height;
    const at = li.getBoundingClientRect();
    setSpreadUp(at.bottom + 4 + h > lim.bottom && at.top - 4 - h >= lim.top);
  }, [armedVoid, spreadShown]);
  const face = payButtonFace(sync, can && !sending && value != null && value > 0 && !over && !dateErr && (shortfall === 0 || chosen != null));
  const overdueKey = overdueWordsKey(row);
  const termsText = termsLabel(t, terms, termsUnsetKey([row], row.customerId != null));
  const note = armedNote ? armedNote : sync === 'syncing' ? t('saleLedger.pay.syncing') : sync === 'stale' ? t('saleLedger.pay.staleHelp') : !can ? (row.customerId == null ? t('saleLedger.pay.noBuyer') : row.openSlips.length === 0 && row.pay === 'paid' ? '' : t('saleLedger.pay.confirmFirst'))
    : over ? t('saleLedger.pay.over', { yen: formatYen(openTotal) }) : dateErr;
  // 一言が無い時だけ、同じ席へ差額の 2 釦を出す（一言が先・111）
  const showShort = note === '' && shortfall > 0;
  useEffect(() => {
    if (!focusRef) return undefined;
    focusRef.current = () => document.querySelector<HTMLInputElement>('[data-testid="ledger-pay-amount"]')?.focus();
    return () => { focusRef.current = null; };
  }, [focusRef]);

  const submit = async () => {
    if (sendingRef.current || sync != null || !can || value == null || value <= 0 || over || dateErr || row.customerId == null) return;
    if (shortfall > 0 && chosen == null) return;  // 少なく入ったのに扱いを選んでいない（261③・勝手に締めない）
    const fee = shortFeeToSend(shortChoice, shortfall, true);
    sendingRef.current = true; setSending(true); onSending?.(true);
    let sent = false;
    let failure: unknown;
    try {
      if (!(await beforeSend(row.slipIds))) return;
      await salesInspectionApi.recordPayment({ customerId: row.customerId, slipIds: row.openSlipIds, amount: value, paymentDate: date, method, requestKey: requestKeyOf?.() ?? requestKey.current, ...(fee ? { fee } : {}) });
      sent = true; requestKey.current = newClientRequestId();
      toast.success(t('saleLedger.pay.recorded', { yen: formatYen(value) }), { id: 'ledger-pay' });
      // 送った額は空にする。残の取り直しが遅い・失敗しても、同じ額をもう一度押して 2 本目を立てない（Codex P1）。
      // 取り直せれば宿主が key を変えて作り直し、既定の額（新しい残）が入る
      touched.current = true; setAmount('');
      await onDone();
    } catch (error) {
      failure = error;
      toast.error(getApiErrorMessage(error, t('saleLedger.pay.recordFailed')));
    } finally {
      sendingRef.current = false; setSending(false);
      if (!sent) onSending?.(false, failure);
    }
  };
  const voidOne = async (paymentId: number) => {
    if (armedVoid !== paymentId) { setArmedVoid(paymentId); return; }
    if (sendingRef.current) return;
    setArmedVoid(null); sendingRef.current = true; setSending(true);
    try {
      const wide = spreadOf ? spreadOf(paymentId) : null;
      if (!(await beforeSend(row.slipIds, 'void'))) return;
      await salesInspectionApi.voidPayment(paymentId);
      const count = wide ? spreadGroupCount(wide) : 1;
      if (count > 1) toast.success(t('saleLedger.pay.voidedWide', { count }), { id: 'ledger-pay', duration: 8000 });
      else toast.success(t('saleLedger.pay.voided'), { id: 'ledger-pay' });
      await onDone();
    } catch (error) {
      toast.error(getApiErrorMessage(error, t('saleLedger.pay.voidFailed')));
    } finally {
      sendingRef.current = false; setSending(false);
    }
  };

  return <div className="mt-1 space-y-2" data-testid="ledger-pay-section">
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm tabular-nums sm:grid-cols-[auto_9rem_auto_9rem]">
      <dt className="text-content-secondary">{t('saleLedger.confirmedAmount')}</dt>
      <dd className="font-bold">{settled ? formatYen(row.total) : <span className="font-normal text-content-tertiary">{t('saleLedger.step3Pending')}</span>}</dd>
      <dt className="text-content-secondary">{t('saleLedger.pay.dueDate')}</dt>
      {/* 「仮」の札と期日超過の一言は席をいつも取っておく（出入りで下を動かさない・111） */}
      <dd className={row.overdue ? 'accent-red font-semibold' : ''} data-testid="ledger-pay-due">
        <span className="flex items-center gap-1">
          <span>{row.dueDate ?? '—'}</span>
          <span data-testid="ledger-due-provisional" aria-hidden={!row.dueProvisional || undefined} title={row.dueProvisional ? t('saleLedger.pay.provisionalTitle') : undefined}
            className={`inline-flex h-5 w-6 shrink-0 items-center justify-center rounded border border-current text-xs font-semibold ${row.dueProvisional ? (row.overdue ? '' : 'text-content-secondary') : 'invisible'}`}>{t('saleLedger.pay.provisionalTag')}</span>
        </span>
        <span className="block h-4 truncate text-xs leading-4" data-testid="ledger-due-overdue" title={overdueKey ? t(overdueKey) : undefined}>{overdueKey ? t(overdueKey) : ''}</span>
      </dd>
      <dt className="text-content-secondary">{t('saleLedger.pay.paid')}</dt>
      <dd>{row.pay === 'none' ? '—' : row.pay === 'norecord' ? <span className="text-content-tertiary" title={t('saleLedger.pay.noRecordTitle')}>{t('saleLedger.pay.noRecord')}</span> : formatYen(row.paid)}</dd>
      <dt className="text-content-secondary">{t('saleLedger.pay.rest')}</dt>
      <dd className="font-semibold">{row.rest == null ? '—' : formatYen(row.rest)}</dd>
    </dl>
    <div className="flex items-center gap-2 text-sm">
      <span className="text-content-secondary">{t('saleLedger.pay.termsLabel')}</span>
      <span className="min-w-0 truncate" data-testid="ledger-pay-terms" title={termsText}>{termsText}</span>
      <button type="button" disabled={row.customerId == null} onClick={onEditTerms} className={`${btn} border-line text-content-secondary`}>{t('saleLedger.pay.editTerms')}</button>
    </div>
    <div className="rounded-lg border border-line bg-surface-alt px-3 py-2">
      <PaymentInputs idPrefix="ledger-pay" amount={amount} onAmount={v => { touched.current = true; setAmount(v); }} date={date} onDate={setDate} onDateError={setDateErr} method={method} onMethod={setMethod} disabled={!can || sending} />
      <div className="mt-2 flex items-center gap-3">
        {/* 錠の間は字だけ差し替える。席は定幅（111） */}
        <button type="button" data-testid="ledger-pay-submit" data-sync={sync}
          disabled={face.disabled}
          onClick={() => (face.mode === 'resync' ? onResync?.() : void submit())}
          className={`${btn} min-h-touch w-40 shrink-0 justify-center overflow-hidden px-3 ${face.warn ? PAY_BTN_WARN : PAY_BTN_PRIMARY}`}>
          <span className="truncate">{t(face.labelKey)}</span>
        </button>
        {/* 一言の席はいつも取っておく（出入りで下を動かさない・111）。少なく入った時は同じ席が 2 釦になる（261③） */}
        {showShort
          ? <ShortChoiceButtons idPrefix="ledger-pay" shortfall={shortfall} chosen={chosen} feeAllowed onChoose={kind => setShortChoice({ kind, diff: shortfall })} disabled={sending} />
          : <p className={`h-5 min-w-0 flex-1 truncate text-sm ${over || dateErr || armedNote ? 'accent-red' : 'text-content-secondary'}`} role="status" title={note || undefined}>{note}</p>}
      </div>
    </div>
    {row.payments.length > 0 && <ul className="divide-y divide-line rounded-lg border border-line text-sm tabular-nums" data-testid="ledger-pay-list">
      {row.payments.map(p => <li key={p.paymentId} className="relative flex items-center gap-3 px-3 py-1.5">
        <span className="w-24 shrink-0">{p.paymentDate}</span>
        <span className="w-16 shrink-0 text-content-secondary">{t(methodKey(p.method))}</span>
        <span className="w-28 shrink-0 text-right font-semibold">{formatYen(p.allocated)}</span>
        <span className="min-w-0 flex-1 truncate text-xs text-content-secondary">{p.allocated !== p.amount ? t('saleLedger.pay.ofTotal', { yen: formatYen(p.amount) }) : ''}{(p.fee ?? 0) > 0 ? `${p.allocated !== p.amount ? ' ' : ''}${t('saleLedger.pay.feeOf', { yen: formatYen(p.fee ?? 0) })}` : ''}{p.operatorName ? ` ${p.operatorName}` : ''}</span>
        {onRealloc && <button type="button" data-testid="ledger-pay-realloc" disabled={sending || armedVoid != null} onClick={() => onRealloc(p.paymentId)}
          className={`${btn} w-[7.5rem] border-line text-content-secondary`}>{t('saleLedger.realloc.open')}</button>}
        <button type="button" disabled={sending} onClick={() => void voidOne(p.paymentId)} onBlur={() => setArmedVoid(a => (a === p.paymentId ? null : a))}
          className={`${btn} w-[7.5rem] ${armedVoid === p.paymentId ? 'border-red-600 bg-red-600 text-white' : 'border-line text-red-700 dark:text-red-400'}`}>
          {t(armedVoid === p.paymentId ? 'saleLedger.pay.voidConfirm' : 'saleLedger.pay.void')}</button>
        {spread && armedVoid === p.paymentId && <div ref={spreadRef} role="note" data-testid="ledger-void-spread" data-up={spreadUp || undefined}
          className={`absolute right-3 z-20 ${spreadUp ? 'bottom-full mb-1' : 'top-full mt-1'} w-72 rounded-lg border border-red-600 bg-surface-card px-3 py-2 text-sm shadow-lg`}>
          <p className="font-semibold accent-red">{t('saleLedger.pay.voidSpread', { count: spreadGroupCount(spread) })}</p>
          <ul className="mt-1 space-y-0.5">
            {spread.groups.map(g => <li key={g.key} className="flex gap-2"><span className="w-12 shrink-0">{g.date.slice(5).replace('-', '/')}</span>
              <span className="min-w-0 flex-1 truncate" title={g.customerName}>{g.customerName}</span><span className="shrink-0 font-semibold">{formatYen(g.allocated)}</span></li>)}
            {spread.unseen > 0 && <li className="text-content-secondary" data-testid="ledger-void-unseen">{t('saleLedger.pay.voidUnseen', { yen: formatYen(spread.unseen) })}</li>}
            {spread.unapplied > 0 && <li className="text-content-secondary" data-testid="ledger-void-unapplied">{t('saleLedger.pay.voidUnapplied', { yen: formatYen(spread.unapplied) })}</li>}
          </ul>
        </div>}
      </li>)}
    </ul>}
  </div>;
}

/** 締め日・支払日を決める窓 */
export function TermsDialog({ customerId, customerName, terms, onClose, onSaved }: {
  customerId: number; customerName: string; terms: InspectionBuyerTerms | undefined; onClose: () => void; onSaved: () => void;
}) {
  const { t } = useI18n();
  useLayer(PAY_DIALOG_LAYER, true);
  const [closing, setClosing] = useState(terms?.closingDay == null ? '' : String(terms.closingDay));
  const [payment, setPayment] = useState(terms?.paymentDay == null ? '' : String(terms.paymentDay));
  const [saving, setSaving] = useState(false);
  const read = (v: string) => (v.trim() === '' ? null : parseYen(v));
  const c = read(closing); const p = read(payment);
  const err = (closing.trim() !== '' && (c == null || c < 1 || c > 31)) || (payment.trim() !== '' && (p == null || p < 1 || p > 31))
    ? t('saleLedger.pay.termsRange') : (c == null) !== (p == null) ? t('saleLedger.pay.termsBoth') : '';
  const save = async (clear = false) => {
    if (!clear && err) return;
    setSaving(true);
    try {
      const res = await salesInspectionApi.putTerms(customerId, clear ? { closingDay: null, paymentDay: null } : { closingDay: c, paymentDay: p });
      toast.success(t('saleLedger.pay.termsSaved', { count: res.data.redrawn }), { id: 'ledger-terms' });
      onSaved();
    } catch (error) {
      toast.error(getApiErrorMessage(error, t('saleLedger.pay.termsFailed')));
    } finally {
      setSaving(false);
    }
  };
  const field = (id: string, label: string, v: string, set: (s: string) => void) => <label htmlFor={id} className="flex items-center gap-2 text-sm">
    <span className="w-24">{label}</span>
    <input id={id} data-testid={id} inputMode="numeric" value={v} onChange={e => set(e.target.value)} placeholder="1〜31"
      className="h-9 w-20 rounded border border-line bg-surface-input px-2 text-right tabular-nums focus:border-blue-600 focus:outline-none" />
    <span className="text-content-secondary">{t('saleLedger.pay.dayUnit')}</span>
  </label>;
  return <Modal title={t('saleLedger.pay.termsTitle', { name: customerName })} ariaLabel={t('saleLedger.pay.termsTitle', { name: customerName })} onClose={onClose} maxWidth="max-w-md">
    <div className="space-y-3 px-4 pb-4 pt-2">
      <p className="text-sm text-content-secondary">{t('saleLedger.pay.termsHelp')}</p>
      {field('ledger-terms-closing', t('saleLedger.pay.closingDay'), closing, setClosing)}
      {field('ledger-terms-payment', t('saleLedger.pay.paymentDay'), payment, setPayment)}
      <p className="h-5 text-sm accent-red" role="status">{err}</p>
      <div className="flex justify-end gap-2">
        <button type="button" disabled={saving || (terms?.closingDay == null && terms?.paymentDay == null)} onClick={() => void save(true)} className={`${btn} mr-auto border-line text-content-secondary`}>{t('saleLedger.pay.termsClear')}</button>
        <button type="button" onClick={onClose} className={`${btn} border-line`}>{t('saleLedger.pay.cancel')}</button>
        <button type="button" data-testid="ledger-terms-save" disabled={saving || !!err || (c == null && p == null)} onClick={() => void save()} className={`${btn} border-blue-600 bg-blue-600 px-4 text-white`}>{t('saleLedger.pay.save')}</button>
      </div>
    </div>
  </Modal>;
}

/** 買主ごとの札（一覧の代わりに出す） */
export type BuyerSync = PaySync;

export function BuyerCards({ buyers, termsOf, onRecord, onEditTerms, onShowRows, syncOf, onResync, tendency = null, onRetryTendency }: {
  buyers: BuyerSummary[];
  /** 札の下 2 行「買主の引き方」（裁定 282〔仮番〕・草稿 G）。参考だけ —— 何も入れない・止めない（124） */
  tendency?: BuyerTendencyLoad | null;
  /** 引き方を読めなかった時の「もう一度読む」 */
  onRetryTendency?: () => void;
  termsOf: (customerId: number) => InspectionBuyerTerms | undefined;
  onRecord: (b: BuyerSummary) => void;
  /** 入金を送った後、残を読み直している間（syncing）と読み直せなかった（stale）買主。古い残で 2 本目を立てさせない（Codex P2） */
  syncOf?: (customerId: number) => BuyerSync | undefined;
  /** 読み直せなかった買主の残をもう一度読む */
  onResync?: (b: BuyerSummary) => void;
  onEditTerms: (b: BuyerSummary) => void;
  /** その買主の仕切を一覧で見る */
  onShowRows: (b: BuyerSummary) => void;
}) {
  const { t } = useI18n();
  if (buyers.length === 0) return <p className="p-6 text-base text-content-secondary">{t('salesInspection.emptyFilter')}</p>;
  return <div className="grid gap-3 p-3 [grid-template-columns:repeat(auto-fill,minmax(19rem,1fr))]" data-testid="sales-ledger-buyers">
    {buyers.map(b => {
      const sync = syncOf?.(b.customerId);
      const face = payButtonFace(sync, payableRows(b.rows, b.customerId).length > 0);
      const termsText = termsLabel(t, termsOf(b.customerId), termsUnsetKey(b.rows, true));
      return <section key={b.customerId} className={`flex flex-col rounded-xl border bg-surface-card p-3 ${b.overdue ? 'border-red-600/70' : 'border-line'}`} aria-label={b.customerName}>
        <header className="flex items-center gap-2">
          <h3 className="min-w-0 flex-1 truncate text-base font-bold text-content-heading" title={b.customerName}>{b.customerName || t('salesRecords.noName')}</h3>
          <span className={`inline-flex h-6 w-[5.5rem] shrink-0 items-center justify-center rounded-full border text-xs font-semibold ${b.overdue ? 'border-red-600 accent-red' : 'invisible'}`} aria-hidden={!b.overdue || undefined} data-testid="ledger-buyer-overdue"
            title={b.overdueProvisional ? t('saleLedger.pay.overdueProvisional') : undefined}>{t(b.overdueProvisional ? 'saleLedger.pill.overdueProvisional' : 'saleLedger.pill.overdue')}</span>
        </header>
        <p className="mt-0.5 flex items-center gap-2 text-xs text-content-secondary">
          <span className="min-w-0 truncate" data-testid="ledger-buyer-terms" title={termsText}>{termsText}</span>
          <button type="button" onClick={() => onEditTerms(b)} className="shrink-0 text-blue-700 underline dark:text-blue-400">{t('saleLedger.pay.editTerms')}</button>
        </p>
        <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-0.5 text-sm tabular-nums">
          <dt className="text-content-secondary">{t('saleLedger.confirmedAmount')}</dt><dd className="text-right">{formatYen(b.confirmed)}</dd>
          <dt className="text-content-secondary">{t('saleLedger.pay.paid')}</dt><dd className="text-right">{formatYen(b.paid)}</dd>
          <dt className="text-content-secondary">{t('saleLedger.pay.rest')}</dt><dd className={`text-right font-bold ${b.overdue ? 'accent-red' : ''}`}>{formatYen(b.rest)}</dd>
          <dt className="text-content-secondary">{t('saleLedger.filter.wait')}</dt><dd className="text-right">{t('saleLedger.pay.groups', { count: b.waiting })}</dd>
        </dl>
        <BuyerTendencyRows load={tendency} customerId={b.customerId} onRetry={onRetryTendency} />
        <div className="mt-3 flex gap-2">
          <button type="button" onClick={() => onShowRows(b)} className={`${btn} flex-1 border-line text-content-secondary`}>{t('saleLedger.pay.showRows')}</button>
          {/* 読み直しの間・失敗はこの釦の字だけ差し替える（席の幅は不変・111） */}
          <button type="button" data-testid="ledger-buyer-record" data-sync={sync}
            disabled={face.disabled}
            onClick={() => (face.mode === 'resync' ? onResync?.(b) : onRecord(b))}
            title={face.title === 'stale' ? t('saleLedger.pay.staleHelp') : face.title === 'notReady' ? t('saleLedger.pay.nothingToPay') : undefined}
            className={`${btn} flex-1 overflow-hidden ${face.warn ? PAY_BTN_WARN : PAY_BTN_PRIMARY}`}>
            <span className="truncate">{t(face.labelKey)}</span>
          </button>
        </div>
      </section>;
    })}
  </div>;
}

/**
 * 札の下 2 行（草稿 G）: 回数の多い品名 2 つの「いつも x%（n 回）」。席は常に 2 行ぶん 40px ——
 * 読み込み中・記録なし・読めなかった時も同じ高さで、札の釦の位置を動かさない（111）。
 */
function BuyerTendencyRows({ load, customerId, onRetry }: { load: BuyerTendencyLoad | null; customerId: number; onRetry?: () => void }) {
  const { t } = useI18n();
  const { lines, error } = buyerTendencyLines(load, customerId);
  return <div className="mt-2 h-10 text-xs leading-5 text-content-secondary" data-testid="ledger-buyer-tendency">
    {lines.map((l, i) => <div key={i} className="flex h-5 min-w-0 items-center gap-1" data-testid="ledger-buyer-tendency-line"
      title={l ? (l.title ? t(l.title.key, l.title.params) : [l.name, t(l.key, l.params)].filter(Boolean).join(' ')) : undefined}>
      {l && <>
        {/* 切るのは品名だけ。「いつも x%（n 回）」の数は欠けさせない（全文は title） */}
        {l.name && <b className="min-w-0 truncate font-semibold text-content">{l.name}</b>}
        <span className={l.name ? 'shrink-0 whitespace-nowrap' : 'min-w-0 truncate'}>{t(l.key, l.params)}</span>
        {i === 0 && error && onRetry && <button type="button" onClick={onRetry}
          className="shrink-0 rounded border border-line px-1 text-[11px] leading-4 text-content-secondary hover:bg-surface-hover">{t('salesInspection.tendency.retry')}</button>}
      </>}
    </div>)}
  </div>;
}

/** 買主の入金を、選んだ仕切（古い日から）へ充てる窓 */
export function BuyerPaymentDialog({ buyer, beforeSend, onClose, onDone, onSending, sync, requestKeyOf, shortRef, carry }: {
  buyer: BuyerSummary; beforeSend: (slipIds: number[]) => Promise<boolean>; onClose: () => void; onDone: () => unknown;
  /** 買主を間違えて取り消した入金（ほかの買主から持ってきた時だけ）。額・日・方法を入れておく。組は選ばせる（勝手に充てない） */
  carry?: PaymentCarry;
  /** 送り始め（true）と、送れずに終わった（false）を宿主へ。対話框を閉じて開き直しても、送っている間はその買主の釦を塞いでおく（Codex P1） */
  /** 送り始め（true）と、送れずに終わった（false・失敗なら error 付き）を宿主へ */
  onSending?: (on: boolean, error?: unknown) => void;
  /** 宿主が買主ごとに持つ請求の鍵（立ったか分からない失敗の後も同じ鍵で送り直す・Codex P1 #1550）。無ければ窓ごとの鍵 */
  requestKeyOf?: () => string;
  /** 宿主の買主ごとの錠（ほかの入口が送っている・残を読み直せていない間は送らない・Codex P1 #1549） */
  sync?: BuyerSync;
  /** 快捷键「差額を手数料で締める／未収で残す」（261③） */
  shortRef?: ShortChoiceRef;
}) {
  const { t } = useI18n();
  useLayer(PAY_DIALOG_LAYER, true);
  const list = useMemo(() => payableRows(buyer.rows, buyer.customerId), [buyer]);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(carry ? [] : list.filter(x => x.preset).map(x => x.row.key)));
  const slips = list.filter(x => picked.has(x.row.key)).flatMap(x => x.row.openSlips);
  const openTotal = slips.reduce((a, s) => a + s.rest, 0);
  const [amount, setAmount] = useState(() => (carry ? String(carry.amount) : String(openTotal || '')));
  const touched = useRef(carry != null);
  // 選び直したら、まだ額を打っていなければ選んだ残に合わせる
  useEffect(() => { if (!touched.current) setAmount(openTotal > 0 ? String(openTotal) : ''); }, [openTotal]);
  const [date, setDate] = useState(() => carry?.paymentDate ?? jstToday());
  const [dateErr, setDateErr] = useState('');
  const [method, setMethod] = useState<PaymentMethodCode>(carry?.method ?? 'BANK_TRANSFER');
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const requestKey = useRef(newClientRequestId());  // 窓を開くたびに 1 つ（後端は同じ鍵で 1 本だけ入金）
  const value = parseYen(amount);
  const preview = allocationPreview(value ?? 0, slips);
  const planOf = new Map(preview.plan.map(p => [p.slipId, p.amount]));
  // 少なく入った差額の扱い（261③）。手数料で締めるのは 1 組ずつ（2 組以上を選んでいる間は「未収で残す」だけ・一括で消し込まない）
  const shortfall = shortfallOf(value, openTotal);
  const groupCount = list.filter(x => picked.has(x.row.key) && x.row.openSlips.length > 0).length;
  const feeAllowed = groupCount === 1;
  const [shortChoice, setShortChoice] = useState<ShortChoice | null>(null);
  const chosen = shortChoiceIn(shortChoice, shortfall, feeAllowed);
  useEffect(() => {
    if (!shortRef) return undefined;
    shortRef.current = kind => { if (shortfall > 0 && (kind === 'keep' || feeAllowed)) setShortChoice({ kind, diff: shortfall }); };
    return () => { shortRef.current = null; };
  }, [shortRef, shortfall, feeAllowed]);
  // 送れない条件は 1 か所（釦の disabled と submit の入口が同じ答えを使う・A #1550 意見 ②）
  const blocked = buyerPaymentBlocked({ sending, sync, value, over: preview.over, dateError: !!dateErr, slipCount: slips.length, shortUnchosen: shortfall > 0 && chosen == null });
  const showShort = shortfall > 0 && preview.over <= 0 && !dateErr;
  const submit = async () => {
    if (sendingRef.current || blocked || value == null) return;  // value == null は blocked に含まれる（型のために書く）
    const fee = shortFeeToSend(shortChoice, shortfall, feeAllowed);
    sendingRef.current = true; setSending(true); onSending?.(true);
    let done = false;
    let failure: unknown;
    try {
      if (!(await beforeSend(slips.map(s => s.slipId)))) return;
      await salesInspectionApi.recordPayment({ customerId: buyer.customerId, slipIds: slips.map(s => s.slipId), amount: value, paymentDate: date, method, requestKey: requestKeyOf?.() ?? requestKey.current, ...(fee ? { fee } : {}) });
      done = true; requestKey.current = newClientRequestId();
      toast.success(t('saleLedger.pay.recorded', { yen: formatYen(value) }), { id: 'ledger-pay' });
      onDone();
    } catch (error) {
      failure = error;
      toast.error(getApiErrorMessage(error, t('saleLedger.pay.recordFailed')));
    } finally {
      sendingRef.current = false; setSending(false);
      if (!done) onSending?.(false, failure);
    }
  };
  return <Modal title={t('saleLedger.pay.buyerTitle', { name: buyer.customerName })} ariaLabel={t('saleLedger.pay.buyerTitle', { name: buyer.customerName })} onClose={onClose} maxWidth="max-w-2xl">
    <div className="space-y-3 px-4 pb-4 pt-2">
      {/* 持ってきた入金は同じ一言の席で言う（行を足さない・111） */}
      <p className={`text-sm ${carry ? 'accent-blue' : 'text-content-secondary'}`} data-testid="ledger-buyer-pay-help">{carry
        ? t('saleLedger.realloc.carryHelp', { date: carry.paymentDate, yen: formatYen(carry.amount), method: t(methodKey(carry.method)) })
        : t('saleLedger.pay.buyerHelp')}</p>
      <ul className="max-h-[45vh] divide-y divide-line overflow-auto rounded-lg border border-line text-sm tabular-nums" data-testid="ledger-buyer-rows">
        {list.map(({ row: r }) => {
          const on = picked.has(r.key);
          const rest = r.openSlips.reduce((a, s) => a + s.rest, 0);
          const take = r.openSlips.reduce((a, s) => a + (planOf.get(s.slipId) ?? 0), 0);
          return <li key={r.key}>
            <label className="flex cursor-pointer items-center gap-3 px-3 py-1.5 hover:bg-surface-hover">
              <input type="checkbox" checked={on} onChange={() => setPicked(prev => { const n = new Set(prev); if (n.has(r.key)) n.delete(r.key); else n.add(r.key); return n; })} className="h-4 w-4" />
              <span className="w-24 shrink-0">{r.date}</span>
              <span className="w-24 shrink-0 text-xs text-content-secondary">{r.pay === 'norecord' ? t('saleLedger.pay.noRecord') : r.state === 'old' ? t('saleLedger.state.old') : r.overdue ? t('saleLedger.pill.overdue') : t('saleLedger.pill.payWait')}</span>
              <span className="min-w-0 flex-1 truncate text-content-secondary">{r.firstName}{r.moreNames > 0 ? ` ${t('saleLedger.moreNames', { count: r.moreNames })}` : ''}</span>
              <span className="w-28 shrink-0 text-right">{formatYen(rest)}</span>
              <span className={`w-28 shrink-0 text-right font-semibold ${on && take > 0 ? 'accent-blue' : 'text-content-tertiary'}`}>{on ? `→ ${formatYen(take)}` : ''}</span>
            </label>
          </li>;
        })}
      </ul>
      <PaymentInputs idPrefix="ledger-buyer-pay" amount={amount} onAmount={v => { touched.current = true; setAmount(v); }} date={date} onDate={setDate} onDateError={setDateErr} method={method} onMethod={setMethod} disabled={sending} />
      {/* 一言の席は h-8 で固定。少なく入った時は同じ席が 2 釦になる（行を足さない・111・261③） */}
      <div className="flex h-8 items-center" data-testid="ledger-buyer-pay-status">
        {showShort
          ? <ShortChoiceButtons idPrefix="ledger-buyer-pay" shortfall={shortfall} chosen={chosen} feeAllowed={feeAllowed} onChoose={kind => setShortChoice({ kind, diff: shortfall })} disabled={sending} />
          : <p className={`min-w-0 flex-1 truncate text-sm ${preview.over > 0 || dateErr ? 'accent-red' : 'text-content-secondary'}`} role="status">
            {preview.over > 0 ? t('saleLedger.pay.over', { yen: formatYen(preview.open) }) : dateErr ? dateErr : t('saleLedger.pay.picked', { count: picked.size, yen: formatYen(preview.open) })}
          </p>}
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} className={`${btn} border-line`}>{t('saleLedger.pay.cancel')}</button>
        <button type="button" data-testid="ledger-buyer-pay-submit" disabled={blocked} onClick={() => void submit()}
          className={`${btn} min-h-touch border-blue-600 bg-blue-600 px-4 text-white`}>{t('saleLedger.pay.record')}</button>
      </div>
    </div>
  </Modal>;
}

/** 配分を直す窓の層（抽屉の Escape がこの窓ごと閉じないように） */
const REALLOC_DIALOG_LAYER = 'sales-ledger-realloc-dialog';

/** 「直す」「買主違い」の 2 度押しを快捷键から押す入口（裁定 234） */
export interface ReallocKeys { submit: () => void; wrongBuyer: () => void }

/**
 * 入金 1 本の充て先を、同じ買主の別の組へ移す窓（線主 11-16・大王 11-16 問答卡）。
 * 日・額・方法は変わらない。組は最初から選ばない（今の充て先に印だけ）。前 → 後を見せ、2 度押して初めて直す。
 * 買主を間違えた入金はここで直さない —— 取り消して、額・日・方法を正しい買主の入金欄へ持っていく（組は選び直し）。
 */
export function ReallocDialog({ paymentId, customerId, customerName, rows, beforeSend, onClose, onDone, onWrongBuyer, keysRef, shortRef }: {
  paymentId: number; customerId: number; customerName: string;
  /** その買主の組（表に在る分） */
  rows: LedgerRow[];
  beforeSend: (slipIds: number[], mode?: 'pay' | 'void') => Promise<boolean>;
  onClose: () => void;
  /** 直した・取り消した後。売掛金の欄を取り直し終わるまで待てる */
  onDone: () => Promise<unknown>;
  /** 買主違いで取り消した後（額・日・方法を正しい買主の入金欄へ） */
  onWrongBuyer: (carry: PaymentCarry) => void;
  keysRef?: React.MutableRefObject<ReallocKeys | null>;
  shortRef?: ShortChoiceRef;
}) {
  const { t } = useI18n();
  useLayer(REALLOC_DIALOG_LAYER, true);
  const [info, setInfo] = useState<ReallocInfo | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    setLoadErr('');
    salesInspectionApi.reallocation(paymentId)
      .then(r => { if (alive) setInfo(r.data); })
      .catch(err => { if (alive) { setInfo(null); setLoadErr(getApiErrorMessage(err, t('saleLedger.realloc.loadFailed'))); } });
    return () => { alive = false; };
  }, [paymentId, attempt, t]);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [shortChoice, setShortChoice] = useState<ShortChoice | null>(null);
  const [armed, setArmed] = useState<'submit' | 'wrong' | null>(null);
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const amount = Number(info?.amount ?? 0);
  const { groups, outside } = useMemo(() => reallocGroups(rows, customerId, info?.current ?? []), [rows, customerId, info]);
  const pickedGroups = groups.filter(g => picked.has(g.key));
  const choice = reallocChoice(amount, pickedGroups);
  const chosen = shortChoiceIn(shortChoice, choice.shortfall, choice.feeAllowed);
  const fee = shortFeeToSend(shortChoice, choice.shortfall, choice.feeAllowed);
  const sides = reallocSides(groups, outside, choice, fee ?? 0);
  const block = reallocBlockKey({ loaded: info != null, sending, blocked: info?.blocked ?? null, outside: outside.length, picked: pickedGroups.length,
    over: choice.over, shortUnchosen: choice.shortfall > 0 && chosen == null, same: sides.same });
  useEffect(() => {
    if (!shortRef) return undefined;
    shortRef.current = kind => { if (choice.shortfall > 0 && (kind === 'keep' || choice.feeAllowed)) setShortChoice({ kind, diff: choice.shortfall }); };
    return () => { shortRef.current = null; };
  }, [shortRef, choice.shortfall, choice.feeAllowed]);
  // 選び直したら 2 度押しはやり直し（見ていない充て方で直さない）
  useEffect(() => { setArmed(a => (a === 'submit' ? null : a)); }, [picked, shortChoice]);
  const toggle = (key: string) => setPicked(prev => { const next = new Set(prev); if (next.has(key)) next.delete(key); else next.add(key); return next; });
  const touchedSlips = () => [...new Set([...groups.filter(g => g.mine > 0 || g.feeNow > 0).flatMap(g => g.slips.map(x => x.slipId)), ...choice.slipIds])];

  const submit = async () => {
    if (block != null || !info || sendingRef.current) return;
    if (armed !== 'submit') { setArmed('submit'); return; }
    setArmed(null); sendingRef.current = true; setSending(true);
    try {
      if (!(await beforeSend(touchedSlips()))) return;
      const res = await salesInspectionApi.reallocate(paymentId, { slipIds: choice.slipIds, token: info.token, ...(fee ? { fee } : {}) });
      toast.success(t(res.data.changed ? 'saleLedger.realloc.done' : 'saleLedger.realloc.unchanged'), { id: 'ledger-pay' });
      await onDone();
      onClose();
    } catch (error) {
      toast.error(getApiErrorMessage(error, t('saleLedger.realloc.failed')));
      setAttempt(a => a + 1);  // 誰かが先に直した・請求書に載った等: 今の充て方を読み直す
    } finally {
      sendingRef.current = false; setSending(false);
    }
  };
  const wrongBuyer = async () => {
    if (!info || sendingRef.current) return;
    if (armed !== 'wrong') { setArmed('wrong'); return; }
    setArmed(null); sendingRef.current = true; setSending(true);
    try {
      if (!(await beforeSend(touchedSlips(), 'void'))) return;
      await salesInspectionApi.voidPayment(paymentId);
      onWrongBuyer({ fromCustomerId: customerId, amount, paymentDate: info.paymentDate ?? jstToday(), method: carryMethod(info.method) });
      toast.success(t('saleLedger.realloc.carried', { yen: formatYen(amount) }), { id: 'ledger-pay', duration: 10000 });
      await onDone();
      onClose();
    } catch (error) {
      toast.error(getApiErrorMessage(error, t('saleLedger.pay.voidFailed')));
    } finally {
      sendingRef.current = false; setSending(false);
    }
  };
  const submitRef = useRef(submit); submitRef.current = submit;
  const wrongRef = useRef(wrongBuyer); wrongRef.current = wrongBuyer;
  useEffect(() => {
    if (!keysRef) return undefined;
    keysRef.current = { submit: () => void submitRef.current(), wrongBuyer: () => void wrongRef.current() };
    return () => { keysRef.current = null; };
  }, [keysRef]);

  const others = groups.filter(g => g.mine === 0 && g.feeNow === 0).length;
  const showShort = armed !== 'wrong' && block !== 'loading' && block !== 'backend' && block !== 'outside' && choice.shortfall > 0 && choice.over === 0;
  const outsideNos = outside.map(s => s.slipNo ?? s.slipId ?? '—').join('・');
  // 買主違いを 1 度押した間は、同じ席で「取り消して持ち越す」ことを言う（111）
  const statusText = armed === 'wrong' ? t('saleLedger.realloc.wrongBuyerHelp')
    : block === 'loading' ? (loadErr || t('saleLedger.realloc.loading'))
    : block === 'backend' ? info?.blocked ?? ''
    : block === 'outside' ? t('saleLedger.realloc.outside', { nos: outsideNos })
    : block === 'pick' ? t(others === 0 ? 'saleLedger.realloc.noOther' : 'saleLedger.realloc.pick')
    : block === 'over' ? t('saleLedger.realloc.over', { yen: formatYen(amount), open: formatYen(choice.open) })
    : block === 'same' ? t('saleLedger.realloc.same')
    : block === 'sending' ? t('saleLedger.pay.syncing')
    : t('saleLedger.realloc.ready');
  const statusRed = armed === 'wrong' || block === 'backend' || block === 'outside' || block === 'over' || (block === 'loading' && loadErr !== '');
  const sideList = (list: { key: string; date: string; amount: number; fee: number }[], testid: string) =>
    <ul className="space-y-0.5" data-testid={testid}>
      {list.length === 0 ? <li className="text-content-tertiary">—</li> : list.map(x => <li key={x.key} className="flex gap-2">
        <span className="w-24 shrink-0">{x.date}</span>
        <span className="w-28 shrink-0 text-right font-semibold">{formatYen(x.amount)}</span>
        <span className="min-w-0 truncate text-xs text-content-secondary">{x.fee > 0 ? t('saleLedger.pay.feeOf', { yen: formatYen(x.fee) }) : ''}</span>
      </li>)}
    </ul>;
  const title = t('saleLedger.realloc.title', { name: customerName || t('salesRecords.noName') });
  return <Modal title={title} ariaLabel={title} onClose={onClose} maxWidth="max-w-3xl">
    <div className="space-y-3 px-4 pb-4 pt-2" data-testid="ledger-realloc">
      {/* 動かさない 3 つ（日・額・方法）。読めるまでは同じ席に「読み込み中」 */}
      <p className="h-6 truncate text-base font-semibold tabular-nums" data-testid="ledger-realloc-payment">{info
        ? t('saleLedger.realloc.payment', { date: info.paymentDate ?? '—', yen: formatYen(amount), method: t(methodKey(info.method)) })
        : ''}</p>
      <p className="text-sm text-content-secondary">{t('saleLedger.realloc.help')}</p>
      <ul className="h-[30vh] divide-y divide-line overflow-auto rounded-lg border border-line text-sm tabular-nums" data-testid="ledger-realloc-groups">
        {groups.map(g => {
          const on = picked.has(g.key);
          const rest = g.slips.reduce((a, x) => a + x.rest, 0);
          const take = g.slips.reduce((a, x) => a + (choice.plan.find(p => p.slipId === x.slipId)?.amount ?? 0), 0);
          const order = pickedGroups.findIndex(x => x.key === g.key) + 1;
          return <li key={g.key}>
            <button type="button" aria-pressed={on} disabled={sending || info == null} onClick={() => toggle(g.key)} data-testid="ledger-realloc-group"
              className="flex w-full items-center gap-3 px-3 py-1.5 text-left hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-60">
              <span aria-hidden className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded border text-xs font-bold ${on ? 'border-blue-600 bg-blue-600 text-white' : 'border-line'}`}>{on ? order : ''}</span>
              <span className="w-24 shrink-0">{g.date}</span>
              <span className="min-w-0 flex-1 truncate text-content-secondary">{g.firstName}{g.moreNames > 0 ? ` ${t('saleLedger.moreNames', { count: g.moreNames })}` : ''}</span>
              {/* 今の充て先の印は席を取っておく（111） */}
              <span className={`w-36 shrink-0 truncate text-xs ${g.mine > 0 || g.feeNow > 0 ? 'accent-amber' : 'invisible'}`} data-testid="ledger-realloc-now">
                {t('saleLedger.realloc.now', { yen: formatYen(g.mine + g.feeNow) })}</span>
              <span className="w-28 shrink-0 text-right">{formatYen(rest)}</span>
              <span className={`w-28 shrink-0 text-right font-semibold ${on && take > 0 ? 'accent-blue' : 'text-content-tertiary'}`}>{on ? `→ ${formatYen(take)}` : ''}</span>
            </button>
          </li>;
        })}
      </ul>
      {/* 前と後は高さを決めておく（選び直しで下の釦を動かさない・111） */}
      <div className="grid h-28 grid-cols-2 gap-3 overflow-auto rounded-lg border border-line px-3 py-2 text-sm tabular-nums" data-testid="ledger-realloc-sides">
        <div><p className="mb-1 text-xs font-semibold text-content-secondary">{t('saleLedger.realloc.before')}</p>{sideList(sides.before, 'ledger-realloc-before')}</div>
        <div><p className="mb-1 text-xs font-semibold text-content-secondary">{t('saleLedger.realloc.after')}</p>{sideList(sides.after, 'ledger-realloc-after')}</div>
      </div>
      {/* 一言の席は h-8 で固定。少なく入った時は同じ席が 2 釦になる（261③・111） */}
      <div className="flex h-8 items-center gap-2" data-testid="ledger-realloc-status">
        {showShort && block !== 'sending'
          ? <ShortChoiceButtons idPrefix="ledger-realloc" shortfall={choice.shortfall} chosen={chosen} feeAllowed={choice.feeAllowed} onChoose={kind => setShortChoice({ kind, diff: choice.shortfall })} disabled={sending} />
          : <p className={`min-w-0 flex-1 truncate text-sm ${statusRed ? 'accent-red' : 'text-content-secondary'}`} role="status" title={statusText}>{statusText}</p>}
        {block === 'loading' && loadErr !== '' && <button type="button" onClick={() => setAttempt(a => a + 1)} className={`${btn} shrink-0 border-line`}>{t('saleLedger.hist.retry')}</button>}
      </div>
      <div className="flex items-center gap-2">
        <button type="button" data-testid="ledger-realloc-wrong" disabled={sending || info == null} onClick={() => void wrongBuyer()} onBlur={() => setArmed(a => (a === 'wrong' ? null : a))}
          title={t('saleLedger.realloc.wrongBuyerHelp')}
          className={`${btn} mr-auto w-56 ${armed === 'wrong' ? 'border-red-600 bg-red-600 text-white' : 'border-line text-red-700 dark:text-red-400'}`}>
          {t(armed === 'wrong' ? 'saleLedger.realloc.wrongBuyerConfirm' : 'saleLedger.realloc.wrongBuyer')}</button>
        <button type="button" onClick={onClose} className={`${btn} border-line`}>{t('saleLedger.pay.cancel')}</button>
        <button type="button" data-testid="ledger-realloc-submit" disabled={block != null} onClick={() => void submit()} onBlur={() => setArmed(a => (a === 'submit' ? null : a))}
          className={`${btn} min-h-touch w-48 justify-center px-4 text-white ${armed === 'submit' ? 'border-red-600 bg-red-600' : 'border-blue-600 bg-blue-600'}`}>
          {t(armed === 'submit' ? 'saleLedger.realloc.submitConfirm' : 'saleLedger.realloc.submit')}</button>
      </div>
    </div>
  </Modal>;
}
