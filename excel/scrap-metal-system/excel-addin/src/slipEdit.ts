/**
 * 大きい開単窓（dialog）の編集の決まり。Web の開単（SlipForm / productPatch / entryEnterRoute）と同じ振る舞いにそろえる:
 *   - 品名を選ぶと 買取は買値とダスト率。販売は 売値 → その品目の前回売値 → 空（大王 11-17「和 Web 一模一样」）、ダスト率は当てない（大王 10-24）
 *   - 区分を切り替えると、品目から入った単価・ダスト率だけ付け替える。手で打った値は触らない
 *   - 月結・振込は登録済みのお客様の買取だけ。販売では支払方法は選べない（灰色・現金扱い）
 *   - Enter: 品名 → 総重量 → 次の行の総重量（大王 09-27 Q-20260927-02）。細目の欄（皮重・ダスト・重量引）は右へ。Shift+Enter は逆
 */
import { emptyLine, isBlankLine, type Draft, type Line, type PaymentMethod, type SlipType } from './model';

export interface PricedProduct { id: number; name: string; unitPrice: number; salePrice?: number | null; dustRate: number }

/** 前回売値（品目名 → 過去の販売明細の最新単価・税抜・客を問わない）。後端 `/slips/sale-price-references` */
export type SaleRefs = ReadonlyMap<string, number> | null | undefined;

/** 販売で当てる売値と出どころ（候補の「売 ¥X」「前売 ¥X」の言い分け用）。どちらも無ければ null＝空欄で手入力 */
export function salePriceSource(p: Pick<PricedProduct, 'name' | 'salePrice'>, refs: SaleRefs): { price: number; source: 'MASTER' | 'LAST' } | null {
  if (p.salePrice != null && Number(p.salePrice) > 0) return { price: Number(p.salePrice), source: 'MASTER' };
  const last = refs?.get(p.name);
  return last != null && last > 0 ? { price: last, source: 'LAST' } : null;
}

export function priceFor(p: PricedProduct, t: SlipType, refs?: SaleRefs): number {
  return t === 'SALE' ? salePriceSource(p, refs)?.price ?? 0 : p.unitPrice;
}

const dustFor = (p: PricedProduct, t: SlipType) => (t === 'SALE' ? 0 : p.dustRate || 0);

export function pickProduct(l: Line, p: PricedProduct, t: SlipType, refs?: SaleRefs): Line {
  return { ...l, productId: p.id, productName: p.name, unitPrice: priceFor(p, t, refs), dustRate: dustFor(p, t), priceByHand: false };
}

export function setPrice(l: Line, price: number): Line {
  return { ...l, unitPrice: price, priceByHand: true };
}

/** 区分の切替。付け替えた行数と、売値が無くて空にした行数を返す（画面で一言出す） */
export function switchType(d: Draft, to: SlipType, products: PricedProduct[], refs?: SaleRefs) {
  let repriced = 0;
  let blanked = 0;
  const lines = d.lines.map((l) => {
    if (l.productId == null) return l;
    const p = products.find((x) => x.id === l.productId);
    if (!p) return l;
    let next = l;
    // ダスト率: 自動で入った値（切替前の区分の当て値）のときだけ切替先の当て値へ
    if (l.dustRate === dustFor(p, d.slipType)) next = { ...next, dustRate: dustFor(p, to) };
    if (!l.priceByHand) {
      const price = priceFor(p, to, refs);
      if (price !== l.unitPrice) {
        if (price === 0) blanked++;
        else repriced++;
        next = { ...next, unitPrice: price };
      }
    }
    return next;
  });
  const paymentMethod: PaymentMethod = to === 'SALE' ? 'CASH' : d.paymentMethod;
  return { draft: { ...d, slipType: to, paymentMethod, lines }, repriced, blanked };
}

export function canPay(d: Draft, pm: PaymentMethod): boolean {
  if (pm === 'CASH') return true;
  return d.slipType === 'PURCHASE' && d.customerId != null;
}

/** お客様を決める／外す。登録客でなくなったら、選べない支払は現金に戻す */
export function setCustomer(d: Draft, c: { id: number; name: string; salesTaxRate?: number | string | null } | undefined, typedName?: string): Draft {
  const rate = c?.salesTaxRate;
  const next: Draft = {
    ...d, customerId: c?.id, customerName: c ? c.name : typedName ?? d.customerName,
    // 販売の税率は客の販売税率（Web の顧客管理で設定）。無ければ空 ＝ 会社既定
    taxRate: rate != null && rate !== '' && Number.isFinite(Number(rate)) ? Number(rate) : undefined,
  };
  // 客を外した: 档案から自動で入れた車牌詳細も外す（手で選んだ分は今来ている車なので残す）
  if (!c && d.plateAuto) { next.plateRegion = ''; next.plateClass = ''; next.plateKana = ''; next.plateAuto = false; next.plateHistoryCar = undefined; }
  if (!canPay(next, next.paymentMethod)) next.paymentMethod = 'CASH';
  return next;
}

/**
 * 「次の空行にコピー」（Web の ⧉）。品名・単価・ダスト率だけを、行 i より下の最初の空行へ（無ければ末尾に足す）。
 * 重量は写さない（量り直す）。品名の無い行は写さない → null
 */
export function copyToNextEmpty(lines: Line[], i: number): { lines: Line[]; row: number } | null {
  const src = lines[i];
  if (!src || !src.productName.trim()) return null;
  const out = lines.slice();
  let row = out.findIndex((l, k) => k > i && isBlankLine(l));
  if (row < 0) { out.push(emptyLine()); row = out.length - 1; }
  out[row] = { ...out[row], productId: src.productId, productName: src.productName, unitPrice: src.unitPrice, priceByHand: src.priceByHand, dustRate: src.dustRate };
  return { lines: out, row };
}

export type Col = 'product' | 'gross' | 'tare' | 'dust' | 'deduction' | 'price';
export const COLS: Col[] = ['product', 'gross', 'tare', 'dust', 'deduction', 'price'];

/** Web entryEnterRoute の FORWARD {0:[0,1],1:[1,1],2:[0,3],3:[0,4],4:[0,5],5:[1,0]} を欄の名前で */
const FWD: Record<Col, { col: Col; dRow: number }> = {
  product: { col: 'gross', dRow: 0 },
  gross: { col: 'gross', dRow: 1 },
  tare: { col: 'dust', dRow: 0 },
  dust: { col: 'deduction', dRow: 0 },
  deduction: { col: 'price', dRow: 0 },
  price: { col: 'product', dRow: 1 },
};
/** Web の BACKWARD {0:[-1,5],1:[0,0],2:[0,1],3:[0,2],4:[0,3],5:[0,1]} */
const BACK: Record<Col, { col: Col; dRow: number }> = {
  product: { col: 'price', dRow: -1 },
  gross: { col: 'product', dRow: 0 },
  tare: { col: 'gross', dRow: 0 },
  dust: { col: 'tare', dRow: 0 },
  deduction: { col: 'dust', dRow: 0 },
  price: { col: 'gross', dRow: 0 },
};

/** Enter で次に行く欄。品名が空でも保存へは飛ばない（Web と同じ。保存は ⌘S / ⌘P） */
export function gridNext(col: Col, shift: boolean): { col: Col; dRow: number } {
  return shift ? BACK[col] : FWD[col];
}

export const PICK_FROM_LIST = '品目一覧から選んでください';

/**
 * 品名欄で Enter を押したとき（統括窗裁定: 品名は品目から選ぶ。打った字は検索語）。
 *   品目に決まっている・空 → 次の欄へ／候補あり → 選んでいる候補（既定は先頭）を取る／0 件 → 止める
 */
export function productEnter(s: { productId?: number; text: string; hits: number }): 'next' | 'pick' | 'reject' {
  if (s.productId != null || !s.text.trim()) return 'next';
  return s.hits > 0 ? 'pick' : 'reject';
}
