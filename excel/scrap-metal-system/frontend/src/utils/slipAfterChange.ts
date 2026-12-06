import type { AfterChangeMethod, SlipAfterChangePreview } from '../api/slips';
import type { TranslationKey } from '../i18n/types';

/**
 * 事後の訂正（裁定 266・大王 2026-11-11 草稿 4DVrZbWucmpP1a7cGBmm63）の画面の判断。
 * 動くもの・止める条件の正本は後端（SlipService.changePaymentMethodAfterTheFact / changeSlipTypeAfterTheFact）。
 * ここは開いた画面に「直すと何が変わるか」を並べるだけで、判定を書き足さない（止める理由は後端の preview が返す）。
 */

export const AFTER_CHANGE_METHODS: readonly AfterChangeMethod[] = ['CASH', 'MONTHLY', 'TRANSFER'];

export type AfterChangeMode = 'payment' | 'type';

export type EffectArea = 'ledger' | 'payable' | 'close' | 'paper';

export interface EffectLine {
  area: EffectArea;
  key: TranslationKey;
  params?: Record<string, string | number>;
}

export type AfterChangeBlock =
  | { kind: 'text'; text: string }
  | { kind: 'key'; key: TranslationKey; toReceivables?: boolean };

const isCash = (m: string | null | undefined) => !m || m === 'CASH';

/** 販売伝票は現金だけ（後端も同じ口径で止める）。仕入なら 3 つとも選べる */
export function methodChoosable(p: Pick<SlipAfterChangePreview, 'slipType'>, m: AfterChangeMethod): boolean {
  return p.slipType !== 'SALE' || m === 'CASH';
}

/** 支払方法を直す画面を止める理由（無ければ null）。作廃・本当の支払は後端の文言 */
export function paymentBlock(p: SlipAfterChangePreview): AfterChangeBlock | null {
  if (p.status === 'VOID') return { kind: 'key', key: 'afterChange.block.void' };
  if (p.slipType === 'SALE') return { kind: 'key', key: 'afterChange.block.saleOnlyCash' };
  if (p.paymentBlock) return { kind: 'text', text: p.paymentBlock };
  return null;
}

/** 仕入／販売を直す画面を止める理由（無ければ null） */
export function typeBlock(p: SlipAfterChangePreview): AfterChangeBlock | null {
  if (p.status === 'VOID') return { kind: 'key', key: 'afterChange.block.void' };
  if (p.split) return { kind: 'key', key: 'afterChange.block.split' };
  if (p.receivableBlock === 'INVOICED') return { kind: 'key', key: 'afterChange.block.receivableInvoiced', toReceivables: true };
  if (p.receivableBlock === 'PAID') return { kind: 'key', key: 'afterChange.block.receivablePaid', toReceivables: true };
  // 仕入→販売は現金へ揃えるので、月結・振込で本当の支払があれば同じ理由で止まる
  if (p.slipType === 'PURCHASE' && !isCash(p.paymentMethod) && p.paymentBlock) return { kind: 'text', text: p.paymentBlock };
  return null;
}

/** 支払方法を target へ直したときに変わること（4 つの区画を必ず 1 行ずつ・区画の並びは固定＝裁定 111） */
export function paymentEffects(p: SlipAfterChangePreview, target: AfterChangeMethod, yenText: (n: number) => string): EffectLine[] {
  const from = p.paymentMethod;
  const amount = yenText(p.totalAmount ?? 0);
  const slipDay = p.transactionDate ?? '—';
  const same = from === target;
  const cashTouched = !same && (isCash(from) || isCash(target) || from === 'PAY_LATER');
  const lines: EffectLine[] = [];

  // 出納帳
  if (same) lines.push({ area: 'ledger', key: 'afterChange.effect.unchanged' });
  else if (isCash(target)) {
    lines.push(p.printed
      ? { area: 'ledger', key: 'afterChange.effect.ledgerAdd', params: { date: slipDay, amount } }
      : { area: 'ledger', key: 'afterChange.effect.ledgerWhenPrinted' });
  } else if (isCash(from) || from === 'PAY_LATER') {
    lines.push(p.ledgerDate
      ? { area: 'ledger', key: 'afterChange.effect.ledgerRemove', params: { date: p.ledgerDate } }
      : { area: 'ledger', key: 'afterChange.effect.unchanged' });
  } else lines.push({ area: 'ledger', key: 'afterChange.effect.unchanged' });

  // 買掛金
  if (same) lines.push({ area: 'payable', key: 'afterChange.effect.unchanged' });
  else if (isCash(target)) {
    lines.push(p.payableStatus && p.payableStatus !== 'CANCELLED'
      ? { area: 'payable', key: 'afterChange.effect.payableCancel', params: { amount } }
      : { area: 'payable', key: 'afterChange.effect.payableNone' });
  } else if (isCash(from) || from === 'PAY_LATER') {
    lines.push(p.printed
      ? { area: 'payable', key: 'afterChange.effect.payableCreate', params: { amount } }
      : { area: 'payable', key: 'afterChange.effect.payableWhenPrinted' });
  } else lines.push({ area: 'payable', key: 'afterChange.effect.payableKeep' });

  // 日結（現金の出が動く日だけ）
  const day = p.ledgerDate ?? slipDay;
  const closed = p.ledgerDate ? p.ledgerDayClosed : p.dayClosed;
  if (!cashTouched || (!p.printed && !p.ledgerDate)) lines.push({ area: 'close', key: 'afterChange.effect.closeNone' });
  else if (closed || p.dayClosed) lines.push({ area: 'close', key: 'afterChange.effect.closeClosed', params: { date: closed ? day : slipDay } });
  else lines.push({ area: 'close', key: 'afterChange.effect.closeOpen', params: { date: day } });

  // 紙
  lines.push({ area: 'paper', key: p.printed ? 'afterChange.effect.paperKeep' : 'afterChange.effect.paperNotPrinted' });
  return lines;
}

/** 仕入↔販売を直したときに変わること（区画は支払方法の画面と同じ 4 つ） */
export function typeEffects(p: SlipAfterChangePreview, yenText: (n: number) => string): EffectLine[] {
  const toSale = p.slipType === 'PURCHASE';
  const slipDay = p.transactionDate ?? '—';
  const lines: EffectLine[] = [];
  if (toSale) {
    lines.push(p.ledgerDate
      ? { area: 'ledger', key: 'afterChange.effect.ledgerToSale', params: { date: p.ledgerDate } }
      : { area: 'ledger', key: 'afterChange.effect.toSaleRecord' });
    lines.push(!isCash(p.paymentMethod)
      ? { area: 'payable', key: 'afterChange.effect.toSaleCash', params: { amount: yenText(p.totalAmount ?? 0) } }
      : { area: 'payable', key: 'afterChange.effect.payableNone' });
  } else {
    lines.push(p.printed
      ? { area: 'ledger', key: 'afterChange.effect.ledgerToPurchase', params: { date: slipDay } }
      : { area: 'ledger', key: 'afterChange.effect.ledgerWhenPrinted' });
    lines.push({ area: 'payable', key: 'afterChange.effect.payableNone' });
  }
  const touched = p.printed || !!p.ledgerDate;
  const closed = p.ledgerDate ? p.ledgerDayClosed : p.dayClosed;
  if (!touched) lines.push({ area: 'close', key: 'afterChange.effect.closeNone' });
  else if (closed) lines.push({ area: 'close', key: 'afterChange.effect.closeClosed', params: { date: p.ledgerDate ?? slipDay } });
  else lines.push({ area: 'close', key: 'afterChange.effect.closeOpen', params: { date: p.ledgerDate ?? slipDay } });
  lines.push({ area: 'paper', key: p.printed ? 'afterChange.effect.paperKeep' : 'afterChange.effect.paperNotPrinted' });
  return lines;
}

export const EFFECT_AREA_KEY: Record<EffectArea, TranslationKey> = {
  ledger: 'afterChange.area.ledger',
  payable: 'afterChange.area.payable',
  close: 'afterChange.area.close',
  paper: 'afterChange.area.paper',
};

export const METHOD_LABEL_KEY: Record<string, TranslationKey> = {
  CASH: 'purchaseMatrix.payment.CASH',
  MONTHLY: 'purchaseMatrix.payment.MONTHLY',
  TRANSFER: 'purchaseMatrix.payment.TRANSFER',
  PAY_LATER: 'purchaseMatrix.payment.PAY_LATER',
};

/** 出す条件: 作廃でない保存済みの伝票（止める理由は開いた画面で見せる＝押せないボタンを並べない） */
export function canOpenAfterChange(slip: { status?: string | null } | null | undefined): boolean {
  return !!slip && slip.status !== 'VOID';
}
