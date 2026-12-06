export type TransactionDisplayOption = 'REGISTERED' | 'CONFIRMED' | 'CUSTOM';
export interface TransactionDisplaySources {
  registered: { name: string; address: string | null };
  confirmed: { name: string; address: string | null };
}
export interface TransactionDisplayDraft {
  nameChoice: TransactionDisplayOption | null;
  addressChoice: TransactionDisplayOption | null;
  customName: string;
  customAddress: string;
}
export interface TransactionDisplaySelection {
  nameChoice: TransactionDisplayOption;
  addressChoice: TransactionDisplayOption;
  name: string;
  address: string;
}
export function resolveTransactionDisplayChoice(
  sources: TransactionDisplaySources, draft: TransactionDisplayDraft,
): TransactionDisplaySelection | null {
  const { nameChoice, addressChoice } = draft;
  if (!nameChoice || !addressChoice) return null;
  const name = (nameChoice === 'CUSTOM' ? draft.customName :
    nameChoice === 'REGISTERED' ? sources.registered.name : sources.confirmed.name).trim();
  const address = (addressChoice === 'CUSTOM' ? draft.customAddress :
    addressChoice === 'REGISTERED' ? sources.registered.address : sources.confirmed.address)?.trim() ?? '';
  return name && address ? { nameChoice, addressChoice, name, address } : null;
}

const sameKey = (value: string | null | undefined) => (value ?? '').normalize('NFKC').replace(/\s+/g, '');

/**
 * 登録資料と今回確認した内容が（空白・全半角を無視して）姓名・住所ともに同じなら、
 * 選ばせず登録資料をそのまま使う選択を返す。どちらかが違う・空なら null（従来どおり選ばせる）。
 */
export function sameSourcesSelection(sources: TransactionDisplaySources): TransactionDisplaySelection | null {
  const { registered, confirmed } = sources;
  const name = registered.name.trim();
  const address = registered.address?.trim() ?? '';
  if (!name || !address) return null;
  if (sameKey(name) !== sameKey(confirmed.name) || sameKey(address) !== sameKey(confirmed.address)) return null;
  return { nameChoice: 'REGISTERED', addressChoice: 'REGISTERED', name, address };
}

/**
 * 「订单姓名与地址」を<b>選ばせずに</b>決める既定（大王 2026-10-08「这个弹框不要再弹出」
 * 「姓名的本人确认和地址，都按扫描证件上来，不管本人是什么数据，直接覆盖」）。
 * 項目ごとに: 今回の証件（本次确认）の値が在れば<b>常に</b>それ、空なら登録の値。どちらも空の項目が在るときだけ null。
 * この伝票の宛名・取引住所だけを決める（顧客主档は書き換えない —— 10-04 の主档境界の裁定）。
 * 変えたいときは客名の下の「订单姓名与地址」釦から手で直せる。
 */
export function defaultDisplaySelection(sources: TransactionDisplaySources): TransactionDisplaySelection | null {
  const pick = (registered: string | null | undefined, confirmed: string | null | undefined)
    : { choice: TransactionDisplayOption; value: string } | null => {
    const r = (registered ?? '').trim(), c = (confirmed ?? '').trim();
    if (c) return { choice: 'CONFIRMED', value: c };
    if (r) return { choice: 'REGISTERED', value: r };
    return null;
  };
  const name = pick(sources.registered.name, sources.confirmed.name);
  const address = pick(sources.registered.address, sources.confirmed.address);
  if (!name || !address) return null;
  return { nameChoice: name.choice, addressChoice: address.choice, name: name.value, address: address.value };
}

/**
 * いまタブに出ている宛名・住所を、そのまま選択に写す（既に選んだ後で操作員が欄を直したときの再保存用）。
 * 値が登録／今回の証件と（空白・全半角を無視して）同じならその出所、違えば手入力。空なら null。
 */
export function selectionFromValues(
  sources: TransactionDisplaySources, name: string | null | undefined, address: string | null | undefined,
): TransactionDisplaySelection | null {
  const map = (value: string | null | undefined, registered: string | null | undefined, confirmed: string | null | undefined)
    : { choice: TransactionDisplayOption; value: string } | null => {
    const v = (value ?? '').trim(), r = (registered ?? '').trim(), c = (confirmed ?? '').trim();
    if (!v) return null;
    if (c && sameKey(v) === sameKey(c)) return { choice: 'CONFIRMED', value: c };
    if (r && sameKey(v) === sameKey(r)) return { choice: 'REGISTERED', value: r };
    return { choice: 'CUSTOM', value: v };
  };
  const n = map(name, sources.registered.name, sources.confirmed.name);
  const a = map(address, sources.registered.address, sources.confirmed.address);
  return n && a ? { nameChoice: n.choice, addressChoice: a.choice, name: n.value, address: a.value } : null;
}

/** 最終住所が登録住所と（空白・全半角を無視して）同じか。同じなら画面に出さない（登録どおりで知らせる意味がない） */
export function sameAddressKey(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = sameKey(a), y = sameKey(b);
  return x !== '' && x === y;
}
