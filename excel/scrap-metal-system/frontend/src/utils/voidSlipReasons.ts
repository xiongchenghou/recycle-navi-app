/**
 * 伝票を作廃するときの理由（出納帳の「未記入」行・出納帳の行の「伝票ごと作廃」で共用）。
 *
 * <p>理由は監査記録に残る文字列なので、**画面の言語に依らず日本語で固定**する
 * （言語を変えて開いた人が別の文言を記録しない）。画面に出す見出しだけが i18n。</p>
 */

export const VOID_REASON_KEYS = ['duplicate', 'cancelled', 'test', 'other'] as const;
export type VoidReasonKey = (typeof VOID_REASON_KEYS)[number];

const RECORDED: Record<Exclude<VoidReasonKey, 'other'>, string> = {
  duplicate: '重複して入力した',
  cancelled: '取引が取り消された',
  test: 'テストで作った',
};

/** 理由が満たされているか。「その他」は詳しい文言が要る。何も選んでいなければ不可 */
export function isVoidReasonComplete(key: VoidReasonKey | null, detail: string): boolean {
  if (!key) return false;
  return key !== 'other' || detail.trim().length > 0;
}

/** 記録する理由の文字列。不完全なら null（呼び出し側は押せなくする） */
export function buildVoidReason(key: VoidReasonKey | null, detail: string): string | null {
  if (!isVoidReasonComplete(key, detail)) return null;
  const extra = detail.trim();
  if (key === 'other') return extra;
  return extra ? `${RECORDED[key as Exclude<VoidReasonKey, 'other'>]}：${extra}` : RECORDED[key as Exclude<VoidReasonKey, 'other'>];
}
