/**
 * 開き直して捨てた署名（受付 id → 署名の時刻）。署名の中身は持たない。
 * 🔴 PC の手元の受付は次の問い合わせまで古いまま。その間に枚が分かれると「署名済み・完了」と読み違え、
 * 署名し直している人の iPad を閉じて次のタブへ移り、印も残るので本当に署名した後は接力しない（裁定 146⑤・194・11-06 実測）。
 * 時刻で見分けるので、遅れて届いた古い応答にも効き、署名し直せば時刻が変わって自然に外れる。
 * 再読み込みで消えてよい（読み直した受付は新しい）。
 */
const voided = new Map<string, string>();

export function rememberVoidedSignature(session: { id: string; signedAt?: string | null }): void {
  if (session.signedAt) voided.set(session.id, session.signedAt);
}

/** 捨てた署名のままの受付は「まだ読めていない」として null。接力と署名済みの判断の手前に置く */
export function withoutVoidedSignature<T extends { id: string; signedAt?: string | null }>(live: T | null | undefined): T | null {
  if (!live) return null;
  return live.signedAt && voided.get(live.id) === live.signedAt ? null : live;
}
