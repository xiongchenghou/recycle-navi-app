/**
 * 署名の頁の「ペン」案内（D 草稿 一-1・二-1・大王 2026-10-25）。
 *
 * 「ペンでも書けます」を押すと、署名枠の上の小窓でペンの「佐藤 金属」を一回（2026-10-27 D 草稿 AFxPsojMqiX3E3KrDQnMCB・counterSignMiniDemo）。
 * 🔴 見本は署名の canvas に一切描かない（署名の画像に入る）。
 * 実際にペンで書いた客にだけ、次の「お取引の内容」の頁で「ペンを iPad の上に戻してください」を約 8 秒出す。
 */

/** 放笔の札が自動で引っ込むまで。 */
export const PEN_RETURN_HINT_MS = 8000;

/** この署名の間に一度でもペン（pointerType === 'pen'）が落ちたか。書き直して最後が指でも、取ったペンは戻してもらう。 */
export function penWasUsed(pointerTypes: Iterable<string | null | undefined>): boolean {
  for (const t of pointerTypes) if (t === 'pen') return true;
  return false;
}

export interface PenReturnMark {
  sessionId: string;
  at: number;
}

/** 放笔の札は「お取引の内容」の頁で、ペンを使ったのと同じ受付のときだけ。 */
export function penReturnHintApplies(input: {
  step: string;
  sessionId: string | null | undefined;
  mark: PenReturnMark | null;
}): boolean {
  if (input.step !== 'DETAILS' || !input.mark || !input.sessionId) return false;
  return input.mark.sessionId === input.sessionId;
}
