/**
 * 候補の行の中身（Web CustomerSearchDropdown の行と同じ材料・同じ言葉・ja-JP の ui.customerSearch.*）。
 * 大王 11-19「照草稿全改」④: 行の見た目と分かる材料を先に。履歴／編集／詳細は第 2 批。
 * 項目が来ない経路（断網の手元名簿など）では黙る —— 「取引なし」と嘘を言わない。
 */
export type CandHit = {
  id: number; name: string; plateNo?: string; region?: string; lastTransactionAt?: string; salesTaxRate?: number | null;
  plateRegion?: string; plateClass?: string; plateKana?: string;
  usualProduct?: string | null; isSalesPartner?: boolean | null; matchedFormerIdentity?: boolean | null;
  formerName?: string | null; formerPlateNo?: string | null; slipPlateLastUsedAt?: string | null; idDocumentCopied?: boolean | null;
  /** 断網の手元名簿だけが持つ: 証件の写しが無い個人（roster.ts） */
  idMissing?: boolean;
  slipPlateNo?: string | null; slipPlateRegion?: string | null; slipPlateClass?: string | null; slipPlateKana?: string | null;
  totalTransactions?: number | null; totalAmount?: number | null; visitCount12m?: number | null; lastVisitAt?: string | null;
};
export type Chip = { t: string; cls: 'sale' | 'former' | 'used' | 'id' | 'tax'; title?: string };

const md = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;

export function candView(c: CandHit, o: { local: boolean; typedPlate: string; taxNote?: string }) {
  const chips: Chip[] = [];
  if (o.taxNote) chips.push({ t: o.taxNote, cls: 'tax' });
  if (c.isSalesPartner) chips.push({ t: '売', cls: 'sale', title: '売り先（買い手）' });
  if (c.matchedFormerIdentity) chips.push({ t: `旧：${[c.formerName, c.formerPlateNo].filter(Boolean).join('／') || '統合済み'}`, cls: 'former', title: '統合前の名前・車号で一致' });
  if (c.slipPlateLastUsedAt && (c.plateNo ?? '').trim() !== o.typedPlate.trim()) chips.push({ t: `最近 ${md(c.slipPlateLastUsedAt)} にこの車号で取引`, cls: 'used' });
  // 断網では 107 で外さず並べ、印を付ける（11-17 裁定・来網後 Web で写しを登録）
  if (o.local && c.idMissing) chips.push({ t: '証件未登録', cls: 'id', title: '証件の写しがありません。来網後 Web で登録してください' });
  if (c.idDocumentCopied === false && !c.isSalesPartner) chips.push({ t: '証件 未', cls: 'id', title: '本人確認書類の控えがありません' });

  const plate = [c.plateRegion, c.plateClass, c.plateKana, c.plateNo].map((x) => (x ?? '').trim()).filter(Boolean).join(' ');
  const sub = [c.usualProduct ? `いつも ${c.usualProduct}` : '', c.region ?? '', plate !== (c.plateNo ?? '').trim() ? plate : '', o.local ? '手元の名簿から' : '']
    .filter(Boolean);

  const stat: string[] = [];
  if ((c.totalTransactions ?? 0) > 0) {
    stat.push(`¥${Number(c.totalAmount ?? 0).toLocaleString('ja-JP')}`, `${c.totalTransactions}回${c.lastTransactionAt ? ` 最終 ${md(c.lastTransactionAt)}` : ''}`);
  } else if ((c.visitCount12m ?? 0) > 0) {
    stat.push(`年${c.visitCount12m}回${c.lastVisitAt ? ` 最終 ${md(c.lastVisitAt)}` : ''}`);
  } else if (c.totalTransactions === 0 || c.visitCount12m === 0) {
    stat.push('取引なし');
  } else if (c.lastTransactionAt) {
    stat.push(`前回 ${md(c.lastTransactionAt)}`);
  }
  return { name: `${c.name} 様`, chips, sub, stat };
}
