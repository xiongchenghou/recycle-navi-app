import type { CompanyCandidate } from '../api/nta';

/**
 * 国税庁の候補を顧客へ写すときの「並べて選ばせる」判断（BOARD #55/#61・草稿 ② の確定表）。
 *
 * <p>大王の答え（09-26）: 名前は国税庁の正式名へ替える（旧い名前は後端が旧識別子として残す ——
 * Excel 同期・顧客検索はそちらでも当たる）。住所は<b>空のときだけ</b>自動で勾、既にあって違えば並べて人に選ばせる。
 * 登録番号も同じ。<b>黙って上書きしない</b>。</p>
 */
export type ApplyField = 'name' | 'address' | 'registration';

export interface ApplyRow {
  field: ApplyField;
  current: string;
  official: string;
  /** 今の値と違うか（同じなら送らない） */
  differs: boolean;
  defaultChecked: boolean;
}

export function candidateAddress(c: CompanyCandidate): string {
  return `${c.prefectureName ?? ''}${c.cityName ?? ''}${c.streetNumber ?? ''}`.trim();
}

const same = (a: string, b: string) => a.replace(/\s/g, '') === b.replace(/\s/g, '');

export function applyRows(
  current: { name: string; address?: string | null; registration?: string | null },
  c: CompanyCandidate,
): ApplyRow[] {
  const rows: ApplyRow[] = [];
  const name = (current.name ?? '').trim();
  const nameDiffers = !same(name, c.name);
  rows.push({ field: 'name', current: name, official: c.name, differs: nameDiffers, defaultChecked: nameDiffers });

  const addr = candidateAddress(c);
  if (addr) {
    const cur = (current.address ?? '').trim();
    const differs = !same(cur, addr);
    rows.push({ field: 'address', current: cur, official: addr, differs, defaultChecked: differs && cur === '' });
  }
  // 登録が確かめられた候補だけ番号を写せる（未登録・不明の番号を「確認済み」として入れない）
  if (c.invoiceRegistered === true && c.registrationNumber) {
    const cur = (current.registration ?? '').trim();
    const differs = cur !== c.registrationNumber;
    rows.push({ field: 'registration', current: cur, official: c.registrationNumber, differs, defaultChecked: differs && cur === '' });
  }
  return rows;
}

/** 勾を付けた・値が違う行だけ */
export function applyPatch(
  rows: readonly ApplyRow[],
  checked: Partial<Record<ApplyField, boolean>>,
): Partial<Record<ApplyField, string>> {
  const out: Partial<Record<ApplyField, string>> = {};
  for (const r of rows) {
    if (checked[r.field] && r.differs) out[r.field] = r.official;
  }
  return out;
}

/**
 * picker の結果から顧客へ書く名前・住所。正式名（国税庁）を選んだらそれ、無ければ旧番号を外した名前。
 * 4 つの呼び出し側で同じ優先順にするための 1 か所
 */
export function customerPatchFromPick(meta: { officialName?: string; cleanedName?: string; address?: string }):
  { name?: string; address?: string } {
  const name = meta.officialName ?? meta.cleanedName;
  return { ...(name ? { name } : {}), ...(meta.address ? { address: meta.address } : {}) };
}
