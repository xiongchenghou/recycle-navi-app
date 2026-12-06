/**
 * 電話の鍵盤（`PhonePad`）を 1 画面に収める寸法（11-12 実測: 本番 iPad 1024×744・頁頭 81px で
 * 内容 751px ＞ 見える 663px、「電話がない・とばす」「完了」が折り目の下 88px に沈んでいた）。
 *
 * <p>数字の鍵の高さは「見える高さ − 鍵以外の固定の高さ」を 4 段で割る。以前の式は鍵以外を 292px と
 * 見積もっていたが、その後「携帯電話も可」の行と予約の 1 行（灰の「完了」を押したときの一言）が足され、
 * 実際は 380px になっていた —— 足した人が式を直さなかった。だから<b>鍵以外の内訳をここに書き、
 * 鍵盤の段組と同じ数で持つ</b>。段組を変えたらここも変える（`counterPhonePadFit.test.ts` が足し算を固定）。</p>
 */

/** 鍵以外の固定の高さ（px）。内訳は `PHONE_PAD_PARTS` */
export const PHONE_PAD_PARTS = {
  /** 外枠の上 pt-4 */
  padTop: 16,
  /** 題名と「戻る」の行（min-h 56） */
  header: 56,
  /** 番号の行（min-h 56） */
  value: 56,
  /** 鍵盤の上 mt-3 */
  keysTop: 12,
  /** 鍵 4 段の間 gap-3 × 3 */
  keyGaps: 36,
  /** 「携帯電話も可」mt-3 ＋ text-xl 1 行（本人の電話だけ） */
  entryHint: 12 + 28,
  /** 予約の 1 行（h-11） */
  hintSlot: 44,
  /** 釦の行の上 mt-3 */
  actionsTop: 12,
  /** 釦の行（h-72） */
  actions: 72,
  /** 外枠の下 pb-6 */
  padBottom: 24,
} as const;

/** 鍵の高さの下限（主釦と同じ 72px は割らない・精修 v2 ③） */
export const PHONE_PAD_KEY_MIN_PX = 72;
/** 鍵の高さの上限 */
export const PHONE_PAD_KEY_MAX_PX = 104;

/** 鍵以外の固定の高さ。`withSkip`＝本人の電話（「携帯電話も可」の行と「とばす」がある） */
export function phonePadChromePx(withSkip: boolean): number {
  const p = PHONE_PAD_PARTS;
  return p.padTop + p.header + p.value + p.keysTop + p.keyGaps + (withSkip ? p.entryHint : 0)
    + p.hintSlot + p.actionsTop + p.actions + p.padBottom;
}

/** 数字の鍵の min-height（CSS）。見える高さ＝100dvh − 頁頭 */
export function phonePadKeyMinHeight(withSkip: boolean): string {
  return `clamp(${PHONE_PAD_KEY_MIN_PX}px, calc((100dvh - var(--counter-header-h, 0px) - ${phonePadChromePx(withSkip)}px) / 4), ${PHONE_PAD_KEY_MAX_PX}px)`;
}
