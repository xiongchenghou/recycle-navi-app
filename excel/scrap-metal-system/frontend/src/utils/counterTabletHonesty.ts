/**
 * OCR 平板で「出来なかったことを黙らない」判断（/evolve OCR 受付 v1・A1／A2・大王 2026-11-02 問答卡）。
 *
 * <h2>A1 接客中の通信が切れた</h2>
 * <p>以前は待機中だけ「接続できません」を出し、<b>接客中の失敗は黙って捨てていた</b>
 * （`CounterTabletPage` の受付ループ `failed = true` だけ）。客は押しても反応が無い理由を知らない。
 * 1 回の失敗では光らせない（客の前で警告を瞬かせない・旧来の約束）—— 続けて落ちたときだけ、
 * 見出しの左側（会社名の席）を<b>その場で差し替えて</b>一言出す（裁定 111：新しい席を作らない）。</p>
 *
 * <h2>A2 「私ではありません」が PC へ届かなかった</h2>
 * <p>以前は送れなくても「ありがとうございました」を出していた（PC は期限切れまで気づかない）。
 * 送り直しは「証明書がない」と同じ間合い（{@link sendNoIdNotice}）。それでも届かなければ
 * 「送れませんでした。係員にお声がけください」を出し、裏で送り続ける。</p>
 */
import { sendNoIdNotice } from './counterNoIdNotice';

/** 接客中、受付の読み込みがこの回数<b>続けて</b>落ちたら「通信が不安定です」を出す（1 回目は黙る） */
export const COUNTER_LINK_UNSTABLE_AFTER_FAILURES = 2;

export function counterLinkUnstable(consecutiveFailures: number): boolean {
  return consecutiveFailures >= COUNTER_LINK_UNSTABLE_AFTER_FAILURES;
}

/** 届かなかった後、裏で送り直す間隔 */
export const NOT_ME_BACKGROUND_RETRY_MS = 5_000;

/**
 * 「私ではありません」を届ける。
 *
 * <p>🔴 後端の `/reject` は冪等ではない —— 終わった受付には 404（「この受付はすでに終了しています」）を返す。
 * 前の便が実は届いていて応答だけ落ちた場合も、PC が先に取り消した場合も、<b>客から見れば済んでいる</b>ので
 * 404 は届いたと数える（数えないと、届いているのに「送れませんでした」と嘘をつき続ける）。</p>
 */
export async function sendNotMe(
  send: (timeoutMs: number) => Promise<void>,
  opts: Parameters<typeof sendNoIdNotice>[1] = {},
): Promise<'SENT' | 'FAILED' | 'ABANDONED'> {
  return sendNoIdNotice(async (timeoutMs) => {
    try {
      await send(timeoutMs);
    } catch (error) {
      if (isAlreadyEnded(error)) return;
      throw error;
    }
  }, opts);
}

/** 後端が「この受付はすでに終了しています」（404）と答えた */
export function isAlreadyEnded(error: unknown): boolean {
  return (error as { response?: { status?: number } })?.response?.status === 404;
}
