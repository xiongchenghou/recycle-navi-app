import { counterAmountBreakdown, type CounterOffSlipLine } from './counterStampLine';

/** 合計の下の 2 枠（印紙税・ゴミ代）。無い枠は null で、行は詰めない（裁定 111） */
export type CounterReceiptSlot =
  | { key: 'stamp'; amount: string }
  | { key: 'gomi'; amount: string; minus: true; detail?: string }
  | { key: 'gomi'; amount: string; minus: false; inCash: true };

export interface CounterReceipt {
  slots: [CounterReceiptSlot | null, CounterReceiptSlot | null];
  /**
   * 黒線の下の行。今日お金が動かない（月結・後日払い）・販売・支払方法不明は null。
   * same = 差し引きが無く渡す額が合計と同じ —— 額を二度書かず一行の小字にする（D 草稿 4shEoneN・大王 10-30）
   */
  pay: { key: 'cash' | 'transfer' | 'collect'; amount: string; same?: true } | null;
  /** 左下の小字一行（裁定 72）。差し引きのある現金の便だけ */
  note:
    | { key: 'stamp'; stamp: string; pay: string }
    | { key: 'gomi'; gomi: string; pay: string }
    | { key: 'both'; stamp: string; gomi: string; pay: string }
    | { key: 'collect'; gomi: string; pay: string }
    | null;
}

const EMPTY: CounterReceipt = { slots: [null, null], pay: null, note: null };

/**
 * iPad 明細の合計区「収据式」（D 草稿 Kcd9tBU3NRDpPAVZWJpvXU 方案 A・大王 2026-10-29）。表示の判断だけ。
 *
 * <p>額は PC が送った字をそのまま使う（iPad で引き直さない・印紙／ゴミ／税の算法は {@link counterAmountBreakdown} と PC）。
 * 現金以外の伝票はゴミ代を引かず現金で頂く（10-26）ので負号なし・振込額は合計のまま。</p>
 */
export function counterReceipt(input: {
  total?: string;
  slipType?: string;
  stampLine?: { stampDuty: string; actualPayment: string };
  offSlip?: CounterOffSlipLine;
  paymentMethod?: string;
}): CounterReceipt {
  const { total, slipType, stampLine, offSlip, paymentMethod } = input;
  if (!total || slipType === 'SALE') return EMPTY;

  const gomi: CounterReceiptSlot | null = !offSlip
    ? null
    : offSlip.offSlipInCash
      ? { key: 'gomi', amount: offSlip.offSlipTotal, minus: false, inCash: true }
      : { key: 'gomi', amount: offSlip.offSlipTotal, minus: true, ...(offSlip.offSlipDetail ? { detail: offSlip.offSlipDetail } : {}) };
  const slots: CounterReceipt['slots'] = [stampLine ? { key: 'stamp', amount: stampLine.stampDuty } : null, gomi];

  // 古い便は支払方法を送らない: 差し引きが付いていれば現金（印紙・ゴミの差し引きは現金だけ）
  const breakdown = counterAmountBreakdown(stampLine, offSlip);
  const method = paymentMethod ?? (offSlip?.offSlipInCash ? 'NON_CASH' : breakdown ? 'CASH' : undefined);

  if (method === 'TRANSFER') return { slots, pay: { key: 'transfer', amount: total, same: true }, note: null };
  if (method !== 'CASH') return { slots, pay: null, note: null };

  if (!breakdown) return { slots, pay: { key: 'cash', amount: total, same: true }, note: null };
  const { result } = breakdown;
  if (result.key === 'collect') {
    return { slots, pay: { key: 'collect', amount: result.amount }, note: { key: 'collect', gomi: offSlip!.offSlipTotal, pay: result.amount } };
  }
  const deductsGomi = gomi?.minus === true;
  const note: CounterReceipt['note'] = stampLine && deductsGomi
    ? { key: 'both', stamp: stampLine.stampDuty, gomi: offSlip!.offSlipTotal, pay: result.amount }
    : stampLine
      ? { key: 'stamp', stamp: stampLine.stampDuty, pay: result.amount }
      : { key: 'gomi', gomi: offSlip!.offSlipTotal, pay: result.amount };
  return { slots, pay: { key: 'cash', amount: result.amount }, note };
}
