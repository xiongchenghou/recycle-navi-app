/**
 * 取引履歴の伝票詳細（裁定 260 v2）の「顔」の判断。JSX に条件を書かない（並行窓口の作法 ⑦）。
 */

interface SlipTaxFace {
  slipType?: string | null;
  taxRate?: number | null;
}

/** 内税／外税。販売で税率スナップショットが在るものだけ外税（V25）。taxRate=null は旧内税 */
export function detailTaxBasis(slip: SlipTaxFace): 'internal' | 'external' {
  return slip.slipType === 'SALE' && slip.taxRate != null ? 'external' : 'internal';
}

/** 表示する税率。外税（販売・税率スナップショット在り）は伝票の率（8% も在る）、内税は 10% 固定（仕入・旧内税） */
export function detailTaxRate(slip: SlipTaxFace): number {
  return detailTaxBasis(slip) === 'external' ? Number(slip.taxRate) : 10;
}

interface PlateFace {
  plateNo?: string | null;
  region?: string | null;
  plateRegion?: string | null;
  plateClass?: string | null;
  plateKana?: string | null;
}

/** 車牌を 1 行の文字へ（空の部分は詰める）。番号が無ければ空文字 */
export function plateText(p: PlateFace): string {
  if (!p.plateNo) return '';
  return [p.plateRegion || p.region, p.plateClass, p.plateKana, p.plateNo].filter(Boolean).join(' ');
}

export interface DetailDiffLine {
  field: 'plate' | 'customer';
  slip: string;
  file: string;
}

/**
 * この伝票が<b>記録した</b>値と、今の顧客マスタの違い。
 * 当時の記録が空のときは差分にしない（空欄は「違う」ではなく「記録していなかった」）。
 * 比べる相手（顧客マスタ）が無ければ空。
 */
export function detailDiffLines(
  slip: PlateFace & { customerName?: string | null },
  customer: (PlateFace & { name?: string | null }) | null | undefined,
): DetailDiffLine[] {
  if (!customer) return [];
  const out: DetailDiffLine[] = [];
  if (slip.plateNo && customer.plateNo && slip.plateNo !== customer.plateNo) {
    out.push({ field: 'plate', slip: plateText(slip), file: plateText(customer) });
  }
  if (slip.customerName && customer.name && slip.customerName !== customer.name) {
    out.push({ field: 'customer', slip: slip.customerName, file: customer.name });
  }
  return out;
}

/**
 * 明細の金額の占める割合（0〜100・最大の行を 100）。負の行・0 の行は 0。
 * 1 行しか無い伝票では比べる相手が居ないので全部 0（棒を出さない）。
 */
export function itemShares(amounts: ReadonlyArray<number | null | undefined>): number[] {
  const values = amounts.map((a) => (typeof a === 'number' && a > 0 ? a : 0));
  const max = Math.max(0, ...values);
  if (values.length < 2 || max <= 0) return values.map(() => 0);
  return values.map((v) => (v > 0 ? Math.max(6, Math.round((v / max) * 100)) : 0));
}

/**
 * 最近の取引の棒の高さ（古い→新しいの順・8〜100）。2 件未満は棒を出さない（空配列）。
 * 入力は API の並び（新しい順）。
 */
export function recentSparkHeights(totalsNewestFirst: ReadonlyArray<number | null | undefined>): number[] {
  if (totalsNewestFirst.length < 2) return [];
  const values = [...totalsNewestFirst].reverse().map((a) => (typeof a === 'number' && a > 0 ? a : 0));
  const max = Math.max(0, ...values);
  return values.map((v) => (max > 0 ? Math.max(8, Math.round((v / max) * 100)) : 8));
}

/** 顔写真の代わりの頭文字（空白を除いた先頭 1 字）。名前が無ければ「?」 */
export function avatarInitial(name: string | null | undefined): string {
  const trimmed = (name ?? '').replace(/[\s\u3000]+/g, '');
  if (!trimmed) return '?';
  return Array.from(trimmed)[0];
}
