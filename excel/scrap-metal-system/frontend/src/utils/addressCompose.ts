/**
 * 住所の組み立てと分解（便4）。
 *
 * <p>客は都道府県・市区町村・町名を<b>選び</b>、番地と建物だけを打つ。
 * 主档には今までどおり 1 本の文字列で入るので、組み立てはここに 1 か所だけ置く。</p>
 *
 * <p>🔴 判断を画面に書かない。この仓库は JSX に判断を埋めて誰も守れなくなる事故を
 * 繰り返している（並行窓口の作法 ⑦）。</p>
 */

export interface AddressParts {
  /** 郵便番号（ハイフン無し 7 桁）。分からないまま進むことがあるので空を許す */
  postalCode: string;
  prefecture: string;
  city: string;
  town: string;
  /** 客が数字盤で打つ。「1-2-3」「12番地4」など形は揃わない */
  banchi: string;
  /** 任意。ここだけ日本語 IME が要る */
  building: string;
}

export const EMPTY_ADDRESS: AddressParts = {
  postalCode: '', prefecture: '', city: '', town: '', banchi: '', building: '',
};

/**
 * 主档へ入れる 1 本の文字列にする。
 *
 * <p>形: `〒252-0328 神奈川県相模原市南区麻溝台1-2-3 ○○ハイツ101`</p>
 *
 * <p>都道府県・市区町村・町名は<b>詰めて</b>書く（日本の住所表記の作法）。
 * 番地の前と建物の前だけ空白を入れる —— 詰めると「麻溝台1-2-3」は読めるが
 * 「麻溝台1-2-3○○ハイツ」は読めなくなる。</p>
 */
export function composeAddress(p: AddressParts): string {
  const head = p.postalCode ? `〒${formatPostalCode(p.postalCode)} ` : '';
  const area = `${p.prefecture}${p.city}${p.town}`;
  const parts = [area + (p.banchi ? p.banchi : '')].filter(Boolean);
  if (p.building.trim()) parts.push(p.building.trim());
  const body = parts.join(' ').trim();
  return (head + body).trim();
}

/** 7 桁を 252-0328 の形へ。7 桁でなければそのまま返す（客が途中まで打っている最中） */
export function formatPostalCode(code: string): string {
  const d = digitsOnly(code);
  return d.length === 7 ? `${d.slice(0, 3)}-${d.slice(3)}` : d;
}

/**
 * 全角・ハイフン・空白を落として数字だけにする。
 *
 * <p>後端の `PostalAddressService.normalizeCode` と<b>同じ口径</b>。
 * 前端で弾いてから送るので後端が呼ばれない場合もあるが、
 * どちらか一方だけ直しても気づけないよう、両方にテストを置いてある。</p>
 */
export function digitsOnly(raw: string): string {
  let out = '';
  for (const ch of raw ?? '') {
    if (ch >= '0' && ch <= '9') out += ch;
    else if (ch >= '０' && ch <= '９') out += String.fromCharCode(ch.charCodeAt(0) - 0xfee0);
  }
  return out;
}

/** 7 桁そろったか（検索を撃つ合図） */
export function isCompletePostalCode(raw: string): boolean {
  return digitsOnly(raw).length === 7;
}

/**
 * 客が押した回数を数える（検収の数字の根拠）。
 *
 * <p>裁定の目標: 郵便番号を知っていれば 12 下、知らなければ 10 下、どちらも<b>漢字 0 個</b>。
 * 画面を作り替えたときにこの数が増えていないかを機械で見る。</p>
 */
export function countTaps(route: 'byPostalCode' | 'byChoosing', banchiDigits: number): number {
  // 郵便番号: 7 桁 ＋ 番地の桁数
  if (route === 'byPostalCode') return 7 + banchiDigits;
  // 選ぶ: 都道府県 1 ＋ かな 1 ＋ 市区町村 1 ＋ かな 1 ＋ 町名 1 ＝ 5 ＋ 番地の桁数
  return 5 + banchiDigits;
}
