/**
 * モバイルの品目カードで「詳細欄」を畳んでよいかの判定。
 *
 * <p>カードは 6 つの入力を常時展開していて 1 枚 268px あり、375px の画面では
 * 2.5 枚しか見えなかった。実務で毎回打つのは <b>品名・総重量・単価</b> の 3 つで、
 * 皮重・ダスト%・ダスト引・重量引 は稀（本番の品目 40 種のうちダスト率が効くのは
 * 鉄くず 1 種、皮重はほぼ 0）。稀なものを畳んで常用を近づける。</p>
 *
 * <p><b>値が入っている欄は絶対に隠さない</b> — 畳んだせいで「打ったのに消えた」
 * ように見えるのが最悪の結果なので、非ゼロが 1 つでもあれば開く。
 * 品目を選ぶと既定ダスト率が入る品目があり、その場合も自動で開く。</p>
 */

export interface SlipItemDetailFields {
  emptyWeight?: string;
  dustRate?: string;
  dustDeduction?: string;
  weightDeduction?: string;
}

/** Presentation warning shared by desktop and touch; calculation itself is unchanged. */
export function hasNegativeRawNet(item: SlipItemDetailFields & { grossWeight?: string }): boolean {
  const rawNet = (parseFloat(item.grossWeight || '') || 0)
    - (parseFloat(item.emptyWeight || '') || 0)
    - (parseFloat(item.dustDeduction || '') || 0)
    - (parseFloat(item.weightDeduction || '') || 0);
  return !!(item.grossWeight || item.emptyWeight) && rawNet < 0;
}

/** '' / '0' / '0.0' / 未定義 は「入っていない」。それ以外の数値は「入っている」 */
export function hasDetailValue(v: string | undefined | null): boolean {
  if (v == null || v === '') return false;
  const n = parseFloat(v);
  return Number.isFinite(n) && n !== 0;
}

/** 詳細欄のうち実際に値が入っている数（トグルのバッジに出す） */
export function detailFilledCount(item: SlipItemDetailFields): number {
  return [item.emptyWeight, item.dustRate, item.dustDeduction, item.weightDeduction]
    .filter(hasDetailValue).length;
}

/** 詳細欄を開いた状態で見せるべきか（= 値が 1 つでも入っているか） */
export function shouldExpandDetail(item: SlipItemDetailFields): boolean {
  return detailFilledCount(item) > 0;
}

/**
 * 伝票を開いたときの初期状態（開閉は**行ごとではなく伝票ごと**）。
 *
 * <p>本番実測（直近1年・作廃を除く 43,000 行）が根拠:
 * 83.1% の行は 3 項目を 1 つも使わない一方、<b>使う伝票では 55.6% が全行で使い、
 * 平均 73.2% の行が使う</b>。＝「たまに 1 行だけ使う」ではなく
 * 「この伝票は詳細を使う／使わない」が実態なので、1 行でも使っていれば全行を開く。</p>
 */
export function shouldExpandDetailForSlip(items: SlipItemDetailFields[]): boolean {
  return items.some(shouldExpandDetail);
}
