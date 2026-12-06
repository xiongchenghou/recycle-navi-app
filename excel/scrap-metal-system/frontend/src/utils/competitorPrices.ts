import type { CompetitorPriceDTO } from '../api/competitorPrices';

/**
 * 競合価格の「その数字を信じてよいか」の判定。
 *
 * <p>この画面を見て自社の単価を決める、という使い方をする以上、
 * <b>いつ取った価格なのかが行ごとに読めなければならない</b>。
 * 後端の取得は「(店, 品名) ごとの最新 1 行」で<b>日付を限っていない</b>ため、
 * 相手のサイトから下架された品目は<b>最後に取れた価格のまま永久に残る</b>。
 * 大畑は「新着買取」カルーセルなので、これは実際に起きる。</p>
 *
 * <p>それでも画面は日付をグループ見出しに 1 個しか出しておらず、
 * 3 週間前の行と今日の行が同じ日付の下に並んで見えていた。</p>
 */

/** 陳腐度の段階 */
export type Freshness = 'fresh' | 'aging' | 'stale';

export interface FreshnessInfo {
  days: number;
  level: Freshness;
  /** 画面に出す短い文字。fresh のときは null（毎行に「0日前」と出しても邪魔なだけ） */
  label: string | null;
}

/**
 * 取得日から陳腐度を出す。
 *
 * <p>しきい値の根拠: 定時取得は<b>平日</b>の 9:30 と 13:00。
 * 週末は走らないので、月曜の朝に見える最新は金曜のもの＝ 3 日前になる。
 * だから 2〜3 日は正常の範囲で、警告にすると毎週月曜に狼が来る。
 * 7 日を超えたら「取得が止まっている」か「相手のサイトから消えた」のどちらかで、
 * どちらにせよその数字を根拠に値段は決められない。</p>
 */
export function freshnessOf(priceDate: string | null | undefined, today: Date): FreshnessInfo {
  if (!priceDate) return { days: -1, level: 'stale', label: '取得日不明' };

  const [y, m, d] = priceDate.split('-').map(Number);
  if (!y || !m || !d) return { days: -1, level: 'stale', label: '取得日不明' };

  // 日付だけで比べる（時刻を混ぜると同じ日が 0 日前にも 1 日前にもなる）
  const then = Date.UTC(y, m - 1, d);
  const now = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const days = Math.floor((now - then) / 86_400_000);

  if (days <= 1) return { days, level: 'fresh', label: null };
  if (days <= 6) return { days, level: 'aging', label: `${days}日前` };
  return { days, level: 'stale', label: `${days}日前` };
}

/**
 * 同じ自社品目を指している競合の見積もりを集める。
 *
 * <p>対照表では<b>24 の自社品目のうち 13（54%）が 2 つ以上の競合行から指されている</b>。
 * 例えば「真鍮A（付物無）」は 新栄 ¥1,380 / 大畑 真鍮コイン ¥1,340 / 大畑 真鍮/黄銅 ¥1,450 の 3 行。
 * 画面はこの束を {@link buildProductRows}（competitorZones.ts）に渡し、品目 1 行・競合 3 列へ畳む —
 * 行ごとに価格差を出すだけだと、その行しか見ずに値段を決めてしまうのを防ぐため。</p>
 *
 * <p>キーは自社品目名。null（対応なし）の行は束ねない — 対応が無ければ並べる列が無いため。</p>
 */
export function quotesByOurProduct(
  prices: CompetitorPriceDTO[]
): Map<string, CompetitorPriceDTO[]> {
  const map = new Map<string, CompetitorPriceDTO[]>();
  for (const p of prices) {
    if (!p.mappedProductName) continue;
    const list = map.get(p.mappedProductName);
    if (list) list.push(p);
    else map.set(p.mappedProductName, [p]);
  }
  return map;
}

/**
 * グループ見出しに出す取得日の表現。
 *
 * <p>1 個の日付を見出しに貼ると、<b>組の中に別の日の行が混ざっていても気づけない</b>。
 * 揃っていればその日付、割れていれば「最古〜最新」を出して、
 * 「この組は全部同じ日のもの」という誤解を作らない。</p>
 */
export function groupDateLabel(items: CompetitorPriceDTO[]): string | null {
  const dates = items.map((i) => i.priceDate).filter((d): d is string => !!d);
  if (dates.length === 0) return null;
  let min = dates[0];
  let max = dates[0];
  for (const d of dates) {
    if (d < min) min = d;
    if (d > max) max = d;
  }
  return min === max ? max : `${min} 〜 ${max}`;
}
