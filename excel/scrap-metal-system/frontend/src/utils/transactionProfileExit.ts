/**
 * 「当前不能重新选择此订单的资料」の赤い帯に<b>出口</b>を付けるかの判断（大王 2026-10-07・Q-20261007-13「很影响商用体验」）。
 *
 * <p>🔴 拦住必須給出口。受付が終了／期限切れ／別の伝票へ結び付き済みで、後端が「選び直せない（canReselect=false）」と
 * 言うとき、赤い 1 行だけ出して保存を止め続けると、操作員は何をしても進めない。ここでは<b>待てば直るもの</b>
 * （署名待ち・収下待ち）は出口にしない（それは「署名・収下を待つ」が正しい）。</p>
 *
 * <p>返すのは「どの受付を放すか」。判断はここ 1 か所（SlipForm は条件を JSX に埋めない）。</p>
 */
export interface ProfileChoiceExit {
  sessionId: string;
  /** 後端の理由（SESSION_CLOSED / ORDER_CONTEXT_CHANGED / SAVED_ORDER_CONTEXT_REQUIRED …）。受付の文脈が読めない・古いときは STALE */
  reason: string;
}

const WAITING_REASONS: ReadonlyArray<string | null | undefined> = ['WAITING_SIGNATURE', 'WAITING_COLLECTION', null, undefined];

export function profileChoiceExitFor(
  sessionId: string | null | undefined,
  context: { ready?: boolean; canReselect?: boolean; reason?: string | null } | null | undefined,
): ProfileChoiceExit | null {
  if (!sessionId) return null;
  // 文脈が取れない・保存した控えが今の受付と合わない（=古い）。待っても直らない
  if (!context) return { sessionId, reason: 'STALE' };
  if (context.ready && context.canReselect) return null;
  if (WAITING_REASONS.includes(context.reason)) return null;
  return { sessionId, reason: String(context.reason) };
}
