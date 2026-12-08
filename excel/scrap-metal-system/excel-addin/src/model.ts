/**
 * 開単の下書き（面板のメモリ上だけ）と、その場の金額計算。
 *
 * 口径は Web と同じ `frontend/src/utils/calculation.ts`（別名 @calc で直接 import・複製しない）。
 * 買取は**行ごとに 5 円切下**、合計もさらに 5 円切下（大王裁定「Web と同じ」・統括窗 11-18「照建议」）。
 * Web は `useSlipTabStore` が `calculateLine(..., slipType !== 'SALE')`、後端 `/excel/slips` も 6c107a0a6 から同じ。
 * 販売は行の切下なし（税抜の和＋外税）。なので行は `calculateLine(..., 買取か)`、合計は `calcSlipTotals`。
 * 保存後は必ずサーバーの値で上書きし（{@link applyServerSlip}）、ずれたら画面で名乗る。
 */
import { calculateLine, calcSlipTotals, DEFAULT_TAX_RATE } from '@calc';
import { continuationSizes } from './continuation';

export interface Line {
  productId?: number;
  productName: string;
  gross: number;
  tare: number;
  dustRate: number;
  weightDeduction: number;
  unitPrice: number;
  /** 単価を手で打った（区分を切り替えても付け替えない） */
  priceByHand?: boolean;
  /** 保存後にサーバーが返した値（あれば表示はこちら） */
  server?: { dustDeduction: number; netWeight: number; amount: number };
}

export interface Draft {
  /** 同じ clientId の再送はサーバーで 1 回分にしかならない（断網補発の幂等） */
  clientId: string;
  slipNo?: number;
  /** 手元の番号が尽きて仮番で開いた伝票（来網後に後端が正式番号を振る・provisional.ts） */
  provisionalNo?: string;
  customerId?: number;
  customerName: string;
  plateNo: string;
  slipType: SlipType;
  paymentMethod: PaymentMethod;
  lines: Line[];
  /** 備考（伝票の紙に出る・任意） */
  remarks?: string;
  /** 車牌詳細（Web の pendingPlate*）。伝票に載る。客を選んだときは档案の値（plateAuto＝自動で入れた・客を外したら消す） */
  plateRegion?: string;
  plateClass?: string;
  plateKana?: string;
  plateAuto?: boolean;
  /** 档案の車ではない車（この車号で前に切った車）を選んだ: 車牌詳細の完了は主档へ書かない（plateDetail.ts） */
  plateHistoryCar?: { customerId: number; plateNo: string };
  /**
   * 「この伝票を直す」で開いた保存済みの伝票（reopen.ts）。slipNo は edit に置き、draft.slipNo は空のまま
   * （＝台帳に入っていない扱い・打てる）。baseVersion＝開いたときの系統の版、date＝元の伝票の日付
   */
  edit?: { slipNo: number; baseVersion: number; date: string };
  /** 販売の税率(%)。客の販売税率（customers.sales_tax_rate）。空は会社既定（後端と同じ） */
  taxRate?: number | null;
  /** 保存済みなら伝票 id と version */
  saved?: { id: number; version: number; totalAmount: number; taxAmount: number; totalNetWeight: number; mismatch: string[]; printed?: boolean;
    /** 枚ごとの id と番号（紙の順）。続き伝票が無ければ 1 枚。合計は全枚の和 */
    sheets: { id: number; slipNo: number }[] };
}

/** 台帳に入った伝票（保存済・正式番号・仮番）。面板・大窓では直さず、番号も取り直さない */
export function inLedger(d: { saved?: unknown; slipNo?: number; provisionalNo?: string }): boolean {
  return d.saved != null || d.slipNo != null || !!d.provisionalNo;
}

/** 画面に出す番号: 正式番号があればそれ、無ければ仮番、どちらも無ければ undefined */
export function slipNoLabel(d: { slipNo?: number; provisionalNo?: string }): string | undefined {
  return d.slipNo != null ? `No.${d.slipNo}` : d.provisionalNo || undefined;
}

export type SlipType = 'PURCHASE' | 'SALE';
/** 後日払い（PAY_LATER）は支払予定日が要る（紙に刷る）ので Excel 版ではまだ扱わない */
export type PaymentMethod = 'CASH' | 'MONTHLY' | 'TRANSFER';
export const SLIP_TYPE_LABEL: Record<SlipType, string> = { PURCHASE: '買取', SALE: '販売' };
export const PAYMENT_LABEL: Record<PaymentMethod, string> = { CASH: '現金', MONTHLY: '月結', TRANSFER: '振込' };

export function newDraft(clientId: string): Draft {
  return { clientId, customerName: '', plateNo: '', slipType: 'PURCHASE', paymentMethod: 'CASH', lines: [emptyLine()] };
}

export function emptyLine(): Line {
  return { productName: '', gross: 0, tare: 0, dustRate: 0, weightDeduction: 0, unitPrice: 0 };
}

export function isBlankLine(l: Line): boolean {
  return !l.productName.trim() && !l.gross && !l.tare && !l.weightDeduction;
}

/** 品名・重量あり・単価なし（0 も同じ）＝ 伝票に入らない行（Web の isUnpricedItem と同じ・統括窗 11-18）。品名だけの行は入力途中なので数えない */
export function isUnpricedLine(l: Line): boolean {
  return !!l.productName.trim() && !!l.gross && !l.unitPrice;
}

/** 伝票に入る行（空でない・単価未入力でない）。送る・合計・台帳・枚数は全部これで数える */
export function isSlipLine(l: Line): boolean {
  return !isBlankLine(l) && !isUnpricedLine(l);
}

/** 区分は必ず渡す（既定値を置くと、渡し忘れた所だけ黙って違う金額になる） */
export function computeLine(l: Line, slipType: SlipType) {
  if (l.server) return l.server;
  return calculateLine(l.gross, l.tare, l.dustRate, l.weightDeduction, l.unitPrice, slipType !== 'SALE');
}

export function computeTotals(d: Draft) {
  if (d.saved) {
    return { totalNetWeight: d.saved.totalNetWeight, totalAmount: d.saved.totalAmount, taxAmount: d.saved.taxAmount };
  }
  // 7 行を超えたら続き伝票に分かれ、後端は 1 枚ずつ合計・税を出す（販売の外税は枚ごとに丸め）→ 同じく 1 枚ずつ足す
  const amounts: number[] = [];
  let net = 0;
  for (const l of d.lines) {
    if (!isSlipLine(l)) continue;
    const c = computeLine(l, d.slipType);
    net += c.netWeight;
    amounts.push(c.amount);
  }
  let totalAmount = 0;
  let taxAmount = 0;
  let at = 0;
  for (const size of continuationSizes(amounts.length)) {
    const t = calcSlipTotals(d.slipType, amounts.slice(at, at + size).reduce((a, b) => a + b, 0), d.taxRate);
    totalAmount += t.totalAmount;
    taxAmount += t.taxAmount;
    at += size;
  }
  return { totalNetWeight: Math.round(net * 100) / 100, totalAmount, taxAmount };
}

/** 画面に出す販売の税率（calculation.ts の normalizeRate ＝ 後端 SlipTaxCalculator.normalizeRate と同じ域） */
export function saleRate(d: Pick<Draft, 'taxRate'>): number {
  const r = d.taxRate;
  return r == null || !Number.isFinite(r) || r < 0 || r > 100 ? DEFAULT_TAX_RATE : r;
}

/** `POST /excel/slips` の slip 部分。正味・ダスト引・金額は送らない（サーバーが算出し直す） */
/** slipNo は仮番の伝票なら null（番号は後端が振る） */
export function toCreateRequest(d: Draft, slipNo: number | null, today: string) {
  const items = d.lines.filter(isSlipLine).map((l) => ({
    productId: l.productId,
    productName: l.productName.trim(),
    grossWeight: l.gross,
    emptyWeight: l.tare,
    dustRate: l.dustRate,
    weightDeduction: l.weightDeduction,
    unitPrice: l.unitPrice,
  }));
  return {
    slipNo,
    transactionDate: today,
    slipType: d.slipType,
    paymentMethod: d.paymentMethod,
    customerId: d.customerId,
    customerName: d.customerName.trim(),
    plateNo: d.plateNo.trim(),
    // 車牌詳細（空は送らない）
    ...(d.plateRegion?.trim() ? { plateRegion: d.plateRegion.trim() } : {}),
    ...(d.plateClass?.trim() ? { plateClass: d.plateClass.trim() } : {}),
    ...(d.plateKana?.trim() ? { plateKana: d.plateKana.trim() } : {}),
    remarks: d.remarks?.trim() || undefined,
    // 率が分かっている販売だけ送る。空なら後端が 客の率 → 会社既定 で決める（resolveRate）
    taxRate: d.slipType === 'SALE' && d.taxRate != null ? d.taxRate : undefined,
    items,
  };
}

export function validateForSave(d: Draft): string[] {
  const errs: string[] = [];
  if (!d.customerName.trim()) errs.push('お客様の名前を入れてください');
  if (d.paymentMethod !== 'CASH' && d.customerId == null) errs.push(`${PAYMENT_LABEL[d.paymentMethod]}は登録済みのお客様だけ選べます`);
  const lines = d.lines.filter(isSlipLine);
  if (lines.length === 0) errs.push('品目が 1 行もありません');
  lines.forEach((l, i) => {
    if (!l.productName.trim()) errs.push(`${i + 1} 行目: 品名がありません`);
    else if (l.productId == null) errs.push(`${i + 1} 行目: 品名は品目一覧から選んでください`);
    if (l.gross < l.tare) errs.push(`${i + 1} 行目: 皮重が総重量より大きい`);
  });
  return errs;
}

/** Web ja-JP 'slip.note.unpricedRows' と同じ文言 */
export const unpricedNote = (n: number) => `単価未入力の行 ${n} 件は伝票に入りません`;

/** 単価未入力の行（画面の行番号）。買取も販売も同じ（Web と同じ）。止めない・保存時に件数を言う */
export function unpricedRows(d: Draft): number[] {
  return d.lines.flatMap((l, i) => (isUnpricedLine(l) ? [i + 1] : []));
}

interface ServerItem { dustDeduction?: number | string | null; netWeight?: number | string | null; amount?: number | string | null }
interface ServerSlip {
  id: number; slipNo: number; version?: number | null;
  totalAmount: number | string; taxAmount?: number | string | null; totalNetWeight?: number | string | null;
  taxRate?: number | string | null;
  items?: ServerItem[];
}

const num = (v: unknown) => (v == null || v === '' ? 0 : Number(v));

/**
 * サーバーの返した伝票で下書きを上書きする（金額は後端が正）。
 * 面板の見積りと違っていたら、どこが違ったかを mismatch に残す（黙って差し替えない）。
 */
export function applyServerSlip(d: Draft, first: ServerSlip, slips?: ServerSlip[]): Draft {
  // 続き伝票の組（後端が 1 枚ずつ作った）→ 明細は紙の順につなぎ、合計・税・正味は全枚の和
  const group = slips && slips.length > 1 ? slips : [first];
  const s: ServerSlip = group.length === 1 ? group[0] : {
    ...group[0],
    totalAmount: group.reduce((a, x) => a + num(x.totalAmount), 0),
    taxAmount: group.reduce((a, x) => a + num(x.taxAmount), 0),
    totalNetWeight: Math.round(group.reduce((a, x) => a + num(x.totalNetWeight), 0) * 100) / 100,
    items: group.flatMap((x) => x.items ?? []),
  };
  const before = computeTotals({ ...d, saved: undefined });
  const kept = d.lines.filter(isSlipLine);
  const mismatch: string[] = [];
  const lines = kept.map((l, i) => {
    const si = s.items?.[i];
    if (!si) return l;
    const server = { dustDeduction: num(si.dustDeduction), netWeight: num(si.netWeight), amount: num(si.amount) };
    const mine = computeLine({ ...l, server: undefined }, d.slipType);
    if (mine.amount !== server.amount) mismatch.push(`${i + 1} 行目の金額: 面板 ¥${mine.amount} → 系統 ¥${server.amount}`);
    return { ...l, server };
  });
  const totalAmount = num(s.totalAmount);
  if (before.totalAmount !== totalAmount) mismatch.push(`合計: 面板 ¥${before.totalAmount} → 系統 ¥${totalAmount}`);
  return {
    ...d,
    slipNo: s.slipNo,
    lines,
    taxRate: s.taxRate != null && s.taxRate !== '' ? Number(s.taxRate) : d.taxRate,
    saved: {
      id: s.id, version: num(s.version), totalAmount, taxAmount: num(s.taxAmount),
      totalNetWeight: num(s.totalNetWeight), mismatch,
      sheets: group.map((x) => ({ id: x.id, slipNo: x.slipNo })),
    },
  };
}
