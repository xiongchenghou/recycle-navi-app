import type { PriceAlert } from '../api/marketPrices';

/**
 * 建値変動アラートの見出しを組み立てる。
 *
 * 以前の画面はこう出ていた:
 *   COMPETITOR ¥1,750 → ¥1,260  -490 (-28.0%)
 *   COMPETITOR ¥1,260 → ¥1,750  +490 (+38.9%)
 *
 * `metalType` は「アラートの種類」であって品目名ではない。競合スクレイパは
 * そこにリテラル 'COMPETITOR' を入れており、品目も店名も行に残していなかった。
 * だから **何の値段がどこで動いたのか分からず、仕入値を変える判断に使えない**
 * （オーナー「COMPETITOR が何か分からない」）。上下逆の行が並ぶのも、
 * 別々の品目・別々の店の変動が同じ顔で並んでいたから。
 *
 * V24 で product_name / source_name を持たせたので、ここで組み立て直す。
 * 旧行（V24 以前）は復元できないので、そう名乗らせる。
 */

const METAL_NAMES: Record<string, string> = {
  COPPER: '銅',
  ALUMINUM: 'アルミ',
  NICKEL: 'ニッケル',
  ZINC: '亜鉛',
};

export interface AlertLabel {
  /** 主表示。「新栄通商 鉄くず」など */
  title: string;
  /** 副表示（出どころ）。主表示に既に入っていれば null */
  source: string | null;
  /** 品目が復元できない旧行 */
  legacy: boolean;
}

export function buildAlertLabel(a: Pick<PriceAlert, 'metalType' | 'productName' | 'sourceName'>): AlertLabel {
  const product = a.productName?.trim() || '';
  const source = a.sourceName?.trim() || '';

  if (product) {
    return { title: product, source: source || null, legacy: false };
  }

  // 相場アラート（COPPER 等）は品目名を持たないが、metalType がそのまま品目。
  //
  // 出どころは <b>必ず sourceName を優先する</b>。同じ「銅」に自社建値（JX金属・手入力）と
  // 市場参考価格（metals-api(LME)）の 2 系列が並んでおり、どちらも一律「自社建値」と
  // 名乗らせると、市場参考の値動きを自社の建値が動いたと読ませてしまう。
  // sourceName が無いのは V24 以前の行だけで、当時は自社建値しか無かったのでそちらへ倒す。
  const known = METAL_NAMES[a.metalType];
  if (known) {
    return { title: known, source: source || '自社建値', legacy: false };
  }

  // V24 以前の行。品目も店も残っていない
  return { title: '品目不明', source: source || null, legacy: true };
}

/**
 * 同じ日に同じ内容が並ぶのを画面側でも畳む。
 * 後端には V24 で一意制約を入れたが、それ以前に積まれた行が本番に残っている。
 */
export function dedupeAlerts<T extends Pick<PriceAlert, 'metalType' | 'productName' | 'sourceName' | 'oldPrice' | 'newPrice' | 'alertDate'>>(
  alerts: T[]
): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const a of alerts) {
    const key = [a.alertDate, a.metalType, a.sourceName ?? '', a.productName ?? '', a.oldPrice, a.newPrice].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(a);
  }
  return out;
}

/** 1 日ぶんに畳んだ変動 */
export interface FoldedAlert {
  id: number;
  alertDate: string;
  metalType: string;
  productName: string | null;
  sourceName: string | null;
  /** その日の最初の値 */
  oldPrice: number;
  /** その日の最後の値 */
  newPrice: number;
  changeAmount: number;
  changePercent: number;
  /** 畳んだ元の件数（2 以上なら日中に上下している） */
  hops: number;
}

/**
 * <b>同じ日・同じ品目の往復を 1 本の正味変動に畳む。</b>
 *
 * <p>取得は 1 日 2 回走る。同じ日に 「1,750 → 1,260」 と 「1,260 → 1,750」 が
 * 対で並ぶのはそのためで、画面には上下逆の行がひたすら積まれていた。
 * <b>行って戻った日は、その日として見れば動いていない</b>ので出さない。</p>
 *
 * <p>実測（本番相当データ）: 11 行のうち 10 行がこの往復で、
 * 残った 1 行（銅 自社建値 ¥2,360 → ¥2,280）だけが本当の変動だった。</p>
 *
 * <p>入力は新しい順（後端が alert_date DESC, id DESC で返す）を前提とする。
 * 正味は「その日の最も古い oldPrice → 最も新しい newPrice」。</p>
 */
export function foldDailyRoundTrips<
  T extends Pick<PriceAlert, 'id' | 'metalType' | 'productName' | 'sourceName' | 'oldPrice' | 'newPrice' | 'alertDate'>
>(alerts: T[]): FoldedAlert[] {
  const groups = new Map<string, T[]>();
  for (const a of alerts) {
    const key = [a.alertDate, a.metalType, a.sourceName ?? '', a.productName ?? ''].join('|');
    const g = groups.get(key);
    if (g) g.push(a); else groups.set(key, [a]);
  }

  const out: FoldedAlert[] = [];
  for (const g of groups.values()) {
    const newest = g[0];
    const oldest = g[g.length - 1];
    const from = oldest.oldPrice;
    const to = newest.newPrice;
    // 行って戻った日は「動いていない」— 出さない
    if (from === to) continue;
    const diff = to - from;
    out.push({
      id: newest.id,
      alertDate: newest.alertDate,
      metalType: newest.metalType,
      productName: newest.productName ?? null,
      sourceName: newest.sourceName ?? null,
      oldPrice: from,
      newPrice: to,
      changeAmount: diff,
      changePercent: from !== 0 ? (diff / from) * 100 : 0,
      hops: g.length,
    });
  }

  // 日付が新しい順 → 同日なら動きが大きい順（判断に効く順に読ませる）
  return out.sort((x, y) =>
    x.alertDate === y.alertDate
      ? Math.abs(y.changePercent) - Math.abs(x.changePercent)
      : y.alertDate.localeCompare(x.alertDate)
  );
}

/**
 * 「何の値段か分かる行」と「分からない行」に分ける。
 *
 * <p>品目が復元できない行（V24 以前）は主列に出さない。当時は複数の品目が
 * 同じ欠片キー（「{@code )}」など）に潰れていたので、
 * <b>そこに出ている変動幅そのものが当てにならない</b>
 * （実測: 欠片「{@code )}」が 7/23 に ¥2,700、7/31 に ¥1,260 — 別品目同士の差）。
 * 消しはせず件数だけ返し、画面の末尾に「省いています」と出す。</p>
 */
export function splitActionable(folded: FoldedAlert[]): { actionable: FoldedAlert[]; unidentified: number } {
  const actionable = folded.filter(a => !buildAlertLabel(a).legacy);
  return { actionable, unidentified: folded.length - actionable.length };
}
