import type { OffSlipChargeLine, OffSlipChargeType } from '../types';
import { isSaleSlipType } from './slipActionOptions';

/**
 * 別収費用（ゴミ代など・裁定 138〔仮番〕・D 草稿 SRLjKLm638AWxJNFJjtcA9）の<b>表示と送る形だけ</b>。
 *
 * <p>🔴 伝票の合計・消費税・紙・出納帳には入れない（大王「当没收到过这笔钱」）。ここは
 * 客へ渡す額（実際のお支払額 ＝ 合計 − 印紙代 − 別収費用）を見せるため・保存で送るためだけ。
 * 金額の正は後端 {@code OffSlipChargeService.amountOf}（同じ floor(数量 × 単価)）。</p>
 */

/** 数量は 0.1 単位（kg と同じ）。件は整数 */
export function normalizeOffSlipQuantity(quantity: number, unitKind: 'KG' | 'PIECE'): number {
  if (!Number.isFinite(quantity) || quantity <= 0) return 0;
  return unitKind === 'PIECE' ? Math.floor(quantity) : Math.floor(quantity * 10 + 1e-9) / 10;
}

/** 総重量・皮重を持つ行（外場が量ったゴミ・V187） */
export function isWeighedOffSlip(line: Pick<OffSlipChargeLine, 'grossWeight' | 'tareWeight'>): boolean {
  return line.grossWeight != null && line.tareWeight != null;
}

/** 総重量・皮重から数量（各 0.1kg へ切り捨ててから引く＝後端 OffSlipChargeService.quantityOf と同じ）。0 以下は 0 */
export function weighedOffSlipQuantity(grossWeight: number, tareWeight: number): number {
  const g = normalizeOffSlipQuantity(grossWeight, 'KG'), t = normalizeOffSlipQuantity(tareWeight, 'KG');
  return g > t ? Math.round((g - t) * 10) / 10 : 0;
}

/** 金額 = floor(数量 × 単価)（明細の行と同じ截断・後端と同じ） */
export function offSlipAmount(quantity: number, unitPrice: number): number {
  if (!Number.isFinite(quantity) || !Number.isFinite(unitPrice) || quantity <= 0 || unitPrice <= 0) return 0;
  const tenths = Math.floor(quantity * 10 + 1e-9);
  return Math.floor((tenths * Math.round(unitPrice)) / 10);
}

export function offSlipTotal(lines: readonly OffSlipChargeLine[] | null | undefined): number {
  return (lines ?? []).reduce((sum, l) => sum + offSlipAmount(l.quantity, l.unitPrice), 0);
}

/** 単価を種類の既定から変えた行（「既定 ¥300 から変更」） */
export function changedFromDefault(line: OffSlipChargeLine): boolean {
  return line.defaultPrice != null && line.defaultPrice !== line.unitPrice;
}

/** 種類から新しい行（数量は空＝0 で、入れるまで金額 0） */
export function lineFromType(type: OffSlipChargeType): OffSlipChargeLine {
  return {
    chargeTypeId: type.id, name: type.name, unitKind: type.unitKind, unitLabel: type.unitLabel,
    quantity: 0, unitPrice: type.defaultPrice, defaultPrice: type.defaultPrice,
  };
}

/**
 * 品目マスタの「ゴミ」（裁定 151〔仮番〕・D 草稿 v3 ③）: 商品選択・その検索には出さない（貨物と誤って選ばせない）。
 * ゴミは「＋ ゴミ」の行だけで入れる。主档は消さない・変えない（名前で隠すだけ）。本番 10-29 実測で該当 0 件＝守り。
 */
export function isGomiProductName(name: string | null | undefined): boolean {
  const n = (name ?? '').normalize('NFKC').replace(/\s+/g, '');
  return n === 'ゴミ' || n === 'ごみ';
}

/**
 * 「ここから下は紙に出ません」の線（D 草稿 v3 ③）: 貨物が紙の 7 行をちょうど埋めたとき、その下のゴミ行の上に引く。
 * 8 行以上は続き伝票の区切りが出るので引かない（草稿 ④）。ゴミ行は 7 行に数えない。
 */
export function gomiPaperCutLine(goodsRowCount: number, rowsPerSlip: number): boolean {
  return goodsRowCount === rowsPerSlip;
}

/** 買取だけ（裁定 138 問 3）。販売の伝票には「＋ 別収費用」を出さない */
export function offSlipAllowed(slipType: string | null | undefined): boolean {
  return !isSaleSlipType(slipType);
}

/**
 * 保存で送る形。タブが一度も読んでいない（undefined）なら送らない＝後端は触れない（消さない）。
 * 数量 0 の行は入れ忘れとして落とす（金額 0 の行を残さない）。
 * 販売は<b>空の一覧</b>＝付いていた費用を外す（買取から販売へ切り替えると画面から行が消えるので、保存もそれに揃える。
 * 送らないと後端は「触れない」で古い費用を残し、見えないまま数えにだけ載る・Codex 審査 #1149）。
 */
export function offSlipChargesForRequest(
  lines: readonly OffSlipChargeLine[] | undefined, slipType: string | null | undefined,
): OffSlipChargeLine[] | undefined {
  if (!offSlipAllowed(slipType)) return [];
  if (lines === undefined) return undefined;
  return lines
    // 外場の行の鍵（clientKey）は画面だけのもの —— 後端へは送らない
    .map(({ clientKey: _clientKey, ...l }) => {
      // 量った行（V187）は数量を総重量 − 皮重で決め直す（後端も同じ値を求める・CHECK）
      if (!isWeighedOffSlip(l)) return { ...l, quantity: normalizeOffSlipQuantity(l.quantity, l.unitKind) };
      const grossWeight = normalizeOffSlipQuantity(l.grossWeight as number, 'KG');
      const tareWeight = normalizeOffSlipQuantity(l.tareWeight as number, 'KG');
      return { ...l, grossWeight, tareWeight, quantity: weighedOffSlipQuantity(grossWeight, tareWeight) };
    })
    .filter((l) => l.quantity > 0)
    .map((l) => ({ ...l, amount: offSlipAmount(l.quantity, l.unitPrice) }));
}

/** 現金以外（月結・振込・後日払い）の伝票: ゴミ代はその場で現金で受け取る（黄の一行） */
export function offSlipCollectInCash(paymentMethod: string | null | undefined): boolean {
  return !!paymentMethod && paymentMethod !== 'CASH';
}

/** 「ゴミ 12.5kg・タイヤ 2本」（客・弹窗に出す内訳。数量 0 の行は出さない） */
export function offSlipDetail(lines: readonly OffSlipChargeLine[] | null | undefined): string {
  return (lines ?? [])
    .filter((l) => l.quantity > 0)
    .map((l) => `${l.name} ${normalizeOffSlipQuantity(l.quantity, l.unitKind)}${l.unitLabel}`)
    .join('・');
}

export interface OffSlipHandOver {
  /** 別収費用の合計（0 なら何も出さない） */
  total: number;
  /** 現金以外の伝票: ゴミ代は客から現金で受け取る（客へ渡す額からは引かない） */
  collectInCash: boolean;
}

/** 弹窗・合計欄で使う。販売・作廃・0 円は null（今までと全く同じ画面） */
export function offSlipHandOver(slip: {
  slipType?: string | null;
  slipStatus?: string | null;
  paymentMethod?: string | null;
  offSlipCharges?: readonly OffSlipChargeLine[] | null;
}): OffSlipHandOver | null {
  // 作廃は VOID（後端 SlipService.delete・canPrintSlip と同じ値）
  if (!offSlipAllowed(slip.slipType) || slip.slipStatus === 'VOID') return null;
  const total = offSlipTotal(slip.offSlipCharges);
  if (total <= 0) return null;
  return { total, collectInCash: offSlipCollectInCash(slip.paymentMethod) };
}

/** 数えの頁の上の 3 つの数（作廃は外す）。袋の額＝現金の伝票で引いた分＋非現金の伝票で現金で頂いた分＝全部 */
export interface OffSlipStatSummary { drawerTotal: number; slipCount: number; nonCashInCash: number }

export function summarizeOffSlipRows(rows: readonly { slipId: number; amount: number; voided?: boolean; paymentMethod?: string | null }[]): OffSlipStatSummary {
  const live = rows.filter((r) => !r.voided);
  return {
    drawerTotal: live.reduce((sum, r) => sum + (r.amount ?? 0), 0),
    slipCount: new Set(live.map((r) => r.slipId)).size,
    nonCashInCash: live.filter((r) => r.paymentMethod && r.paymentMethod !== 'CASH').reduce((sum, r) => sum + (r.amount ?? 0), 0),
  };
}

/**
 * 画面で見られるのは本日を含む直近 7 日だけ（大王 2026-11-19 問答卡）。後端
 * `OffSlipChargeService.VIEW_DAYS` と同じ数。それより前は管理者の CSV でだけ出る（行は消さない）。
 */
export const OFF_SLIP_VIEW_DAYS = 7;

/** 画面で見られる最初の日（YYYY-MM-DD・本日を含めて 7 日） */
export function offSlipViewFloor(today: string): string {
  const [y, m, d] = today.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d - (OFF_SLIP_VIEW_DAYS - 1)));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
}

/** 月の初日と末日（YYYY-MM-DD） */
export function monthRange(day: string): { from: string; to: string } {
  const [y, m] = day.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, '0');
  return { from: `${y}-${mm}-01`, to: `${y}-${mm}-${String(last).padStart(2, '0')}` };
}
