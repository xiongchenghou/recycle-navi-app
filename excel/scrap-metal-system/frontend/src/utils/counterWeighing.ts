/**
 * 計量中の品目数（/evolve OCR 受付 v2 G3・裁定 185 ②）。
 *
 * PC の操作員が明細の行に品名を入れるたびに、iPad の待ち顔へ「係員が計量しています · N 品目」と出す。
 * 🔴 <b>件数だけ</b> —— 金額・品名・重量は送らない（まだ決まっていない数字を客に見せない）。
 * 送るのは件数が変わったときだけ（新しい輪詢は足さない・iPad は今までの読み直しで拾う）。
 */

/** 品名の入った行の数。空行・空白だけの品名は数えない */
export function counterWeighingCount(items: readonly { productName?: string | null }[]): number {
  return items.filter((item) => (item.productName ?? '').trim() !== '').length;
}

export interface WeighingSent { sessionId: string | null; count: number }

/**
 * 今送る件数。送らないなら null。
 * - 受付が無い・管理だけの受付（{@code sessionId} null）は送らない
 * - 受付が替わった直後は、件数が 1 以上なら送る（受付を出す前に打っていた行も数える）。0 なら消す物が無いので送らない
 * - 同じ受付で件数が変わったら送る
 */
export function weighingToSend(last: WeighingSent, now: WeighingSent): number | null {
  if (!now.sessionId) return null;
  if (last.sessionId !== now.sessionId) return now.count > 0 ? now.count : null;
  return last.count === now.count ? null : now.count;
}
