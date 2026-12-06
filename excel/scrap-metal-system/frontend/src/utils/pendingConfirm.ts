import type { SlipTabState } from '../types';
import type { TranslationKey } from '../i18n';

/**
 * 標签の「処理が終わっていない確認」（Q-20261008-10・大王 2026-10-08）。
 * ダイアログは本標签だけを覆うので、閉じずに別の標签へ移れる。移った先でも「あの単はまだ」が見えるよう、
 * 小標・「未処理 N」・標签を閉じるときの注意がこの 1 か所の導出を読む。後日払いは対象にしない（支払は未払い一覧で行う）。
 */
export type PendingConfirmKind = NonNullable<SlipTabState['pendingConfirm']>;

export const pendingBadgeKey = (kind: PendingConfirmKind): TranslationKey => `ui.tab.pending.${kind}` as TranslationKey;
export const pendingKindKey = (kind: PendingConfirmKind): TranslationKey => `ui.tab.pending.kind_${kind}` as TranslationKey;

export function pendingTabsOf<T extends Pick<SlipTabState, 'pendingConfirm'>>(tabs: readonly T[]): T[] {
  return tabs.filter(tab => tab.pendingConfirm != null);
}
