import type { CustomerContact } from '../types';

/**
 * 法人の「本次司机」をどう並べ、何を押せるか（Q-20261008-16・草稿 v2 を大王が承認）。
 * 判断はここに置き、`CorporateDriverPicker` は並べるだけにする。
 *
 * <p>常来の取り方: 担当者ごとの来店履歴の列は無いので、<b>最後に確認・更新された時刻</b>
 * （{@code confirmedAt}／{@code updatedAt}・OCR で本人確認が済むと更新される）を「最近来た順」の代わりに使う。</p>
 */

/** この人数以下なら全員を釦で並べ、検索は出さない */
export const DRIVER_QUICK_ALL_MAX = 4;
/** それより多いとき、釦で出す人数（最近の順） */
export const DRIVER_QUICK_COUNT = 3;
/** 検索結果の最大件数（超えたら「もう少し字を足して」） */
export const DRIVER_SEARCH_MAX = 6;

const stamp = (c: CustomerContact) => {
  const times = [c.confirmedAt, c.updatedAt, c.createdAt].filter((v): v is string => !!v).map(v => Date.parse(v)).filter(Number.isFinite);
  return times.length ? Math.max(...times) : 0;
};

/** 最近の順（同時刻は id の大きい＝後に登録した方を先） */
export function byRecent(contacts: CustomerContact[]): CustomerContact[] {
  return [...contacts].sort((a, b) => stamp(b) - stamp(a) || b.id - a.id);
}

export interface DriverLayout { quick: CustomerContact[]; total: number; searchable: boolean }

/** 名簿に出す人か。「もう来ない」でしまった人は札・検索・拡大の並びに出さない（ドライバーの窓の「しまった」でだけ見える・V12） */
export function onRoster(c: CustomerContact): boolean {
  return !c.manage?.hiddenAt;
}

/** 釦で並べる人と、検索を出すか。customerId を渡せば他社の担当者は混ぜない。しまった人は数えない */
export function driverLayout(contacts: CustomerContact[], customerId?: number): DriverLayout {
  const own = (customerId == null ? contacts : contacts.filter(c => c.customerId === customerId)).filter(onRoster);
  const sorted = byRecent(own);
  const searchable = sorted.length > DRIVER_QUICK_ALL_MAX;
  return { quick: searchable ? sorted.slice(0, DRIVER_QUICK_COUNT) : sorted, total: sorted.length, searchable };
}

/** 片仮名→平仮名・全角半角の揺れ・空白を畳む（入力法を切り替えなくても当たるように） */
export function driverKey(v: string | null | undefined): string {
  return (v ?? '').normalize('NFKC').replace(/[\u30a1-\u30f6]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0x60))
    .replace(/[\s\u3000]+/g, '').toLowerCase();
}

/** 氏名・フリガナのどちらかに含まれる担当者（最近の順・最大 {@link DRIVER_SEARCH_MAX} 件） */
export function driverSearch(contacts: CustomerContact[], query: string): { items: CustomerContact[]; more: number } {
  const q = driverKey(query);
  if (!q) return { items: [], more: 0 };
  const hit = byRecent(contacts.filter(onRoster)).filter(c => driverKey(c.name).includes(q) || driverKey(c.furigana).includes(q));
  return { items: hit.slice(0, DRIVER_SEARCH_MAX), more: Math.max(0, hit.length - DRIVER_SEARCH_MAX) };
}

/**
 * 「已扫描 · 直接签名」か。その会社・その担当者の写しが材料として揃っている（テストの回はテストの写し）ときだけ。
 * 候補行（`CustomerCandidateRow`）と同じ材料を見る。読めない・揃っていない担当者は「先に証件を読む」。
 */
export function driverScanned(contact: CustomerContact, testMode: boolean | null | undefined): boolean {
  const e = contact.counterEvidence;
  return testMode === true ? e?.frontMaterialTest === true : e?.frontMaterialLive === true;
}

export interface QuickSignInput {
  sale: boolean; locked: boolean; deviceReady: boolean; preparing: boolean; alreadyQuick: boolean; hasItems: boolean;
}

/**
 * 「以公司名签」（法人快速）を押せるか。条件は現行の入口（`openCorporateQuick`・`CorporateQuickDialog`）と同じ。
 * 明細が要るのは、本次の核验を記録する必要があるかを<b>金額で判断する</b>ため（客の署名は従来どおり明細の確認より前）。
 */
export function quickSignState(i: QuickSignInput): { enabled: boolean; reasonKey: string | null } {
  if (i.sale) return { enabled: false, reasonKey: 'driverPick.quick.reason.sale' };
  if (i.locked) return { enabled: false, reasonKey: 'driverPick.quick.reason.locked' };
  if (!i.deviceReady) return { enabled: false, reasonKey: 'driverPick.quick.reason.device' };
  if (i.alreadyQuick) return { enabled: false, reasonKey: 'driverPick.quick.reason.already' };
  if (!i.hasItems) return { enabled: false, reasonKey: 'driverPick.quick.reason.noItems' };
  if (i.preparing) return { enabled: false, reasonKey: null };
  return { enabled: true, reasonKey: null };
}

const QUICK_SHORT: Readonly<Record<string, string>> = {
  'driverPick.quick.reason.sale': 'driverPick.quick.short.sale',
  'driverPick.quick.reason.locked': 'driverPick.quick.short.locked',
  'driverPick.quick.reason.device': 'driverPick.quick.short.device',
  'driverPick.quick.reason.already': 'driverPick.quick.short.already',
  'driverPick.quick.reason.noItems': 'driverPick.quick.short.noItems',
};

/**
 * 「以公司名签」の副題の文言キー（総司令 10-09・D 稿 A 案）。押せないときは<b>釦の中で</b>短い理由を言う ——
 * 悬停の title や別の行に頼ると、他の表示（新司機の進行中など）に押し出されて理由が見えなくなる（「拦住必须说出原因」）。
 * 判定（{@link quickSignState}）は変えない。理由の無い灰色（準備中）は従来の副題のまま。
 */
export function quickSubKey(q: { enabled: boolean; reasonKey: string | null }): string {
  return !q.enabled && q.reasonKey ? QUICK_SHORT[q.reasonKey] ?? 'driverPick.quickSub' : 'driverPick.quickSub';
}
