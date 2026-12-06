import { snapshotUnit } from './slipItemSummary';
import { counterOffSlipLine } from './counterStampLine';
import { offSlipHandOver } from './offSlipCharges';
import { stampBasisTotal } from './slipContinuation';
import type { CounterPrintPage, Product, Slip, SlipTabState } from '../types';
import type { ContinuationLayout } from '../hooks/useContinuationLayout';
import { counterDetailsRevision, counterDisplayItems, counterDisplayQuantity, counterDisplayTotal,
  type CounterDetailsSummary, type CounterDisplaySlip } from './counterTablet';
import { entryItemUnit } from './slipEntryUnits';
import { counterStampLine } from './counterStampLine';
import { counterDisplayGroup } from './slipContinuation';

/** 保存の同じ応答から取る。非同期の別 API で旧行と新ヘッダを混ぜない。 */
export function counterPrintPageOf(slip: Pick<Slip, 'id' | 'version' | 'items' | 'totalAmount' | 'taxAmount'>
  & Partial<Pick<Slip, 'totalNetWeight' | 'taxRate' | 'deductionAmount' | 'transitionalRate'>>): CounterPrintPage | undefined {
  if (!Array.isArray(slip.items) || !Number.isFinite(slip.totalAmount) || !Number.isFinite(slip.taxAmount)) return undefined;
  return { slipId: slip.id, version: slip.version, itemCount: slip.items?.length ?? 0,
    totalAmount: slip.totalAmount, taxAmount: slip.taxAmount, totalNetWeight: slip.totalNetWeight,
    taxRate: slip.taxRate, deductionAmount: slip.deductionAmount, transitionalRate: slip.transitionalRate };
}

/** バージョン・枚数が変わった控えは再利用しない。旧下書きは従来のプレビュー経路。 */
export function counterRecordedPages(tab: SlipTabState | undefined): CounterPrintPage[] | undefined {
  if (!tab?.savedSlipId || tab.isDirty || tab.counterGroupSave) return undefined;
  const pages = tab.counterPrintPages;
  const refs = [...(tab.continuationSlips ?? [])].sort((a, b) => a.seq - b.seq);
  if (!pages || pages.some(p => !Number.isFinite(p.totalAmount) || !Number.isFinite(p.taxAmount)) || pages.length !== refs.length + 1 || pages[0].slipId !== tab.savedSlipId
    || (pages[0].version ?? null) !== tab.savedSlipVersion) return undefined;
  if (pages.reduce((sum, p) => sum + p.itemCount, 0) !== tab.items.filter(it => it.productName.trim()).length) return undefined;
  if (refs.some((r, i) => pages[i + 1].slipId !== r.slipId || (pages[i + 1].version ?? null) !== (r.version ?? null))) return undefined;
  return pages;
}

/** 保存応答が渡る間の編集を見落とさない。書き戻した行も含め、次の応答直前に照合する。 */
export function counterGroupSaveFingerprint(tab: SlipTabState): string {
  const { items, customerId, customerName, plateNo, operatorName, remarks, region, slipType, taxRate,
    paymentMethod, payLaterDueDate, pendingPlateRegion, pendingPlateClass, pendingPlateKana,
    applyTransitionalDeduction, notProvidedReason, notProvidedNote, counterResetAt } = tab;
  return JSON.stringify({ items, customerId, customerName, plateNo, operatorName, remarks, region, slipType, taxRate,
    paymentMethod, payLaterDueDate, pendingPlateRegion, pendingPlateClass, pendingPlateKana,
    applyTransitionalDeduction, notProvidedReason, notProvidedNote, counterResetAt });
}

/** PDF fQuantityTotals の表示規則。単位無しの旧票だけ保存ヘッダを使う。 */
function quantityTotal(items: SlipTabState['items'], recordedTotal?: number): string | undefined {
  const named = items.filter(it => it.productName.trim());
  // 単位の記録が無く、どの行も kg と見なす旧票だけ保存ヘッダの合計（端数まで紙と同じ）。タイヤ（本）が混じれば単位ごとに足す
  if (named.every(it => !it.unit?.trim()) && named.every(it => snapshotUnit(it) === 'kg')) {
    return counterDisplayQuantity(recordedTotal, 'kg');
  }
  const sums = new Map<string, number>();
  for (const it of named) {
    const n = Number(it.netWeight);
    if (!Number.isFinite(n) || n === 0) continue;
    const unit = snapshotUnit(it);
    sums.set(unit, (sums.get(unit) ?? 0) + n);
  }
  return [...sums].map(([unit, n]) => counterDisplayQuantity(n, unit)).filter(Boolean).join(' · ') || undefined;
}

/** 税・金額は入力済み/保存済みの値を整形するだけ。税の再計算や行金額の逆算をしない。 */
export function counterDetailsSnapshot(tab: SlipTabState | undefined,
  layout: Pick<ContinuationLayout, 'segments' | 'segmentAmounts'>,
  products?: readonly (Pick<Product, 'name' | 'unit'> & Partial<Pick<Product, 'nameEn' | 'nameZh' | 'nameVi'>>)[]) {
  const pages = counterRecordedPages(tab);
  const total = pages ? pages.reduce((sum, p) => sum + p.totalAmount, 0) : tab?.totalAmount;
  const tax = pages ? pages.reduce((sum, p) => sum + p.taxAmount, 0) : tab?.taxAmount;
  const segmentAmounts = pages && pages.length > 1 ? pages.map(p => p.totalAmount) : layout.segmentAmounts;
  // 未保存の販売は入力表の単位、保存済みは保存応答の単位を使う。控えを変更しない。
  const displayRows = !pages && tab?.slipType === 'SALE' && products
    ? tab.items.map(item => ({ ...item, unit: entryItemUnit(item, products) })) : tab?.items ?? [];
  const group = counterDisplayGroup(displayRows, layout.segments, segmentAmounts);
  const rawItems = pages ? displayRows : group?.rows ?? displayRows;
  const items = counterDisplayItems(rawItems, tab?.slipType === 'SALE', products);
  const slips: CounterDisplaySlip[] | undefined = pages && pages.length > 1
    && pages.reduce((sum, p) => sum + p.itemCount, 0) === items.length
    ? pages.map((p, i) => ({ seq: i + 1, itemCount: p.itemCount, total: counterDisplayTotal(p.totalAmount)! }))
    : group?.slips.map(s => ({ seq: s.seq, itemCount: s.itemCount, total: counterDisplayTotal(s.amount)! }));
  const slipType = tab?.slipType === 'SALE' ? 'SALE' : 'PURCHASE';
  const deduction = pages ? pages.reduce((sum, p) => sum + (p.deductionAmount ?? 0), 0) : tab?.deductionAmount;
  const rate = pages?.[0]?.transitionalRate ?? tab?.deductionRate;
  const taxRate = pages ? pages[0].taxRate : tab?.taxRate;
  const weight = pages && pages.every(p => p.totalNetWeight != null)
    ? pages.reduce((sum, p) => sum + p.totalNetWeight!, 0) : undefined;
  const summary: CounterDetailsSummary = {
    slipType, taxRate: String(taxRate ?? 10), taxAmount: counterDisplayTotal(tax),
    weightTotal: quantityTotal(rawItems, weight ?? (!tab?.savedSlipId ? rawItems.reduce((sum, it) => sum + (Number(it.netWeight) || 0), 0) : undefined)),
    subtotal: slipType === 'SALE' && total != null && tax != null ? counterDisplayTotal(total - tax) : undefined,
    adjustment: deduction != null && deduction > 0
      ? `うち調整 −${counterDisplayTotal(deduction)}${tax != null && rate != null ? `（消費税 ${Math.trunc(tax).toLocaleString('en-US')} の ${100 - rate}%）` : ''}`
      : undefined,
  };
  const stampLine = counterStampLine({ totalAmount: total, segmentAmounts,
    slipType: tab?.slipType, slipStatus: tab?.slipStatus, paymentMethod: tab?.paymentMethod });
  // 別収費用（裁定 138〔仮番〕）: 束の合計で見る（印紙代と同じ基準）。無ければ鍵ごと送らない（版も今までと同じ）
  const offSlip = counterOffSlipLine(tab ? offSlipHandOver(tab) : null, tab?.offSlipCharges,
    stampBasisTotal(total, segmentAmounts), !!stampLine);
  const detailsRev = counterDetailsRevision(rawItems, total, tab?.remarks, stampLine, summary, slips, products, offSlip);
  const sale = slipType === 'SALE'
    ? { mode: 'SALE' as const, subtotal: summary.subtotal, tax: summary.taxAmount, taxRate: Number(summary.taxRate) } : undefined;
  return { ...(sale ?? {}), items, total: counterDisplayTotal(total), remarks: tab?.remarks || undefined, summary, slips,
    ...stampLine, ...offSlip, detailsRev, detailsTotalYen: total,
    // 飲み物のご案内の文（現金＝伝票と代金・それ以外＝伝票）だけが読む。版（detailsRev）には入れない —— 確定後に
    // 支払方法を替えても客に確認し直させない（大王 2026-10-25・判断は utils/counterDrinkPerk.ts）
    ...(tab?.paymentMethod ? { paymentMethod: tab.paymentMethod } : {}) };
}
