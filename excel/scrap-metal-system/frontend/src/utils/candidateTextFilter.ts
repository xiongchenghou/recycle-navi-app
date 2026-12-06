import type { Customer } from '../types';
import { COUNTER_NAME_OLD_TO_NEW } from './counterFlow';
import { fuzzyMatchJapanese } from './romajiKana';

/**
 * 候補一覧の「内容で絞る」（大王 2026-10-13 問答卡「照这个做」・草図 WVs79ovhrw3YKdA9xTKJEF ④）。
 * <ul>
 *   <li>普通の「含む」検索。電話（下何桁でも）・名前・かな・住所・いつもの品目・特徴・車牌のどこかに含まれれば残す</li>
 *   <li>車牌は主档の車・車号で当たった伝票の車（slipPlate＊）・過去伝票の車（plateHistory）。地名・分類番号・かなは 1 台の中で続けて書いても良い（大王 2026-11-08）</li>
 *   <li>空白で区切った語は<b>全部</b>含むこと（AND）</li>
 *   <li>空白・全角半角・旧字体／異体字（渡邊＝渡辺）は同じ字として比べる —— 柜台と同じ表（COUNTER_NAME_OLD_TO_NEW）</li>
 *   <li>🔴 証件番号は絞り込みに使わない（管理員だけの情報・1.3 の統一口径）</li>
 *   <li>ローマ字・ひらがなで名前を探せる従来の曖昧一致も名前の欄では残す</li>
 * </ul>
 * 並びは変えない（車牌詳細の 3 段・来店順をそのまま保つ）。
 */
export function candidateTextTokens(query: string | null | undefined): string[] {
  return (query ?? '').normalize('NFKC').trim().split(/\s+/u).filter(Boolean);
}

function fold(value: string | null | undefined): string {
  let out = '';
  for (const ch of (value ?? '').normalize('NFKC').replace(/[\s\u3000]+/gu, '')) out += COUNTER_NAME_OLD_TO_NEW[ch] ?? ch;
  return out.toUpperCase();
}

const digitsOnly = (value: string | null | undefined) => (value ?? '').replace(/[^0-9]/g, '');

export function candidateMatchesText(c: Customer, tokens: readonly string[]): boolean {
  if (tokens.length === 0) return true;
  const plain = [c.name, c.nameKana, c.pinyin, c.pinyinInitial, c.region, c.plateRegion, c.plateClass, c.plateKana,
    c.plateNo, c.features, c.usualProduct, c.address, c.phone].map(fold);
  // 🔴 車牌詳細は 1 台ずつ続けた形でも見る（湘南402ち・402ち）。主档の車と過去伝票の車（候補カードに出る車・裁定 187）の両方。
  //    台を跨いではつながない（主档の地名と別の車の分類番号で「湘南402」を作らない）（大王 2026-11-08）
  const cars = [
    { region: c.plateRegion || c.region, plateClass: c.plateClass, kana: c.plateKana, plateNo: c.plateNo },
    // 車号で探して伝票から当たった車（候補カードはこの車を出す・plateAsSearched）
    { region: c.slipPlateRegion, plateClass: c.slipPlateClass, kana: c.slipPlateKana, plateNo: c.slipPlateNo },
    ...(c.plateHistory ?? []).map((car) => ({ region: car.plateRegion, plateClass: car.plateClass, kana: car.plateKana, plateNo: car.plateNo })),
  ].map((car) => fold(`${car.region ?? ''}${car.plateClass ?? ''}${car.kana ?? ''}${car.plateNo ?? ''}`));
  plain.push(...cars);
  const names = [c.name, c.nameKana, c.pinyin, c.pinyinInitial].filter(Boolean) as string[];
  const phoneDigits = digitsOnly(c.phone);
  return tokens.every((token) => {
    const key = fold(token);
    if (key && plain.some((field) => field.includes(key))) return true;
    // 電話は「-」や空白の有無を問わず数字だけで（080-1643-6137 を 0801643 でも 6137 でも）
    const digits = digitsOnly(token);
    if (/^[0-9\-‐ー－()（） ]+$/u.test(token) && digits.length >= 2 && phoneDigits.includes(digits)) return true;
    return names.some((field) => fuzzyMatchJapanese(token, field) > 0);
  });
}
