import type { TranslationKey } from '../i18n/types';

/**
 * 🔴 P0 A（大王 2026-10-10 08:19「客人先签字，打印前在电脑上认人，没认的单不让打印」）。
 *
 * <p>認人が決まらず署名へ進んだ受付（待認）は、PC が印刷の前に「この方／新しいお客様／検索して選ぶ」で決める。
 * 取消（私ではありません・強制終了を含む）の受付は待認ではない（伝票は受付が無かった扱い・後端も門を掛けない）。
 * 判定は後端の {@code CounterPendingIdentityService.pending} と同じ口径。</p>
 */
export const PENDING_IDENTITY_OUTCOME = 'PENDING_PC_IDENTITY';

export function counterIdentityPending(session: { status?: string | null; identityResolution?: string | null } | null | undefined): boolean {
  if (!session || session.status === 'CANCELLED' || !session.identityResolution) return false;
  try {
    const o = JSON.parse(session.identityResolution) as { outcome?: unknown };
    return o?.outcome === PENDING_IDENTITY_OUTCOME;
  } catch { return false; }
}

/** 後端の門（正式保存・結び付け・初回印刷）が返す符号 */
export const IDENTITY_PENDING_CODE = 'COUNTER_IDENTITY_PENDING';
export const IDENTITY_SAME_CONFLICT_CODE = 'COUNTER_IDENTITY_SAME_CONFLICT';

function errorCode(error: unknown): string | undefined {
  const code = (error as { response?: { data?: { code?: unknown } } })?.response?.data?.code;
  return typeof code === 'string' ? code : undefined;
}
export function isCounterIdentityPendingError(error: unknown): boolean {
  return errorCode(error) === IDENTITY_PENDING_CODE;
}
export function isCounterIdentitySameConflict(error: unknown): boolean {
  return errorCode(error) === IDENTITY_SAME_CONFLICT_CODE;
}

/**
 * 印刷の入口が共通で呼ぶ（A 審 P2-2）。待認の門に当たったかを判じ、開単頁の外（打印队列・交易履历）では
 * 「開単の画面で決める」案内の文言を返す —— 決められるのは元の操作員・元のタブだけ（後端の約束）なので、
 * 三択の対話框そのものは開単頁（SlipForm）が出す。待認の門でなければ null（呼び手は従来どおり扱う）。
 */
export function handleCounterIdentityPending(error: unknown): TranslationKey | null {
  return isCounterIdentityPendingError(error) ? 'counterIdentity.pendingElsewhere' : null;
}
