/**
 * 受付と伝票を結び付けてよいか（便6・2026-09-18）。
 *
 * <h2>なぜ判断をここへ寄せるか</h2>
 *
 * <p>🔴 <b>本番の実流で踏んだ</b>: 操作員が「保存」を先に押し、「収下」を後に押すと、
 * 写しが顧客へ<b>永久に移らない</b>。しかも画面は理由を言わない。</p>
 *
 * <p>そうなる形はこうだった —— 結び付けは保存の跳びだけに置かれていて、
 * そこは「収下したときに覚えた受付 id」を読む。保存が先なら その id はまだ空で、
 * {@code if (!sessionId) return;} が<b>黙って</b>抜ける。
 * 画面に残るのは「本人确认 未取得」だけで、<b>なぜそうなったかも、どう直すかも出ない</b>
 * （`degrade-silently-is-a-lie-on-screen`）。</p>
 *
 * <p>⚠️ <b>「収下より先に結ぶ」で直してはいけない。</b> 後端は
 * {@code WHERE id = ? AND collected_at IS NOT NULL} を課しており、これは意図的な制約 ——
 * 受け取る前に結ぶと、操作員がまだ中身を見ていない申告が伝票の事実になる。
 * 直すべきは順序の強制ではなく、<b>どちらが先でも拾えるようにすること</b>。</p>
 *
 * <p>だから判断は 1 つ: <b>「収下済み」と「保存済み」が両方そろったか</b>。
 * 揃った瞬間に結ぶ —— 先に揃うのが保存でも収下でも同じ。
 * 2 か所で別々に書くと、片方だけ直った形が必ず生まれる（`fix-the-shape-not-the-callsite`）。</p>
 */

/** 結び付けに要る 2 つ。どちらも揃って初めて意味がある。 */
export interface CounterAttachTarget {
  sessionId: string;
  slipId: number;
}

/**
 * 結び付けてよければその材料を返す。まだなら null。
 *
 * @param collectedSessionId 収下した受付の id。まだ収下していなければ null
 * @param savedSlipId        保存できた伝票の id。まだ保存していなければ null
 */
export function counterAttachTarget(
  collectedSessionId: string | null | undefined,
  savedSlipId: number | null | undefined,
): CounterAttachTarget | null {
  if (!collectedSessionId) return null;
  if (savedSlipId == null || !Number.isFinite(savedSlipId) || savedSlipId <= 0) return null;
  return { sessionId: collectedSessionId, slipId: savedSlipId };
}

/**
 * 後端が「証件で確かめた人と伝票の顧客が違う」として結び付けを断ったか（1.3 独審 HOLD・0feb）。
 *
 * <p>🔴 このときに既定の「写しは預かりに残っているので手で登録できます」を出してはいけない ——
 * 操作員が A の写しを B へ手で付けに行き、後端が止めた事故を画面が手でやらせることになる。
 * 直すのは写しの行き先ではなく<b>伝票の顧客</b>。</p>
 *
 * <p>axios の型に頼らず形だけを見る（`parseCustomerIdentityConflict` と同じ作法）。</p>
 */
export function isCounterIdentityMismatch(err: unknown): boolean {
  const response = (err as { response?: { status?: number; data?: { code?: unknown } } } | null | undefined)?.response;
  return response?.status === 409 && response.data?.code === 'COUNTER_IDENTITY_MISMATCH';
}

/**
 * 同じ断り（{@link isCounterIdentityMismatch}）から、証件で確かめた人の顧客番号を読む。それ以外・読めなければ null。
 *
 * <p>申告の書き戻し（{@code /declared-fields}・{@code /plate-details}）が断られたとき、保存の HOLD と同じ文面で
 * 「その方に選び直して」と名乗るため（2026-09-25 E2E ①）。🔴 車牌の書き戻しは<b>別の 409</b>
 * （他人と車牌が重なる）も返すので、code を見ずに 409 だけで分けてはいけない。</p>
 */
export function counterIdentityMismatchVerifiedId(err: unknown): number | null {
  if (!isCounterIdentityMismatch(err)) return null;
  const id = (err as { response: { data: { verifiedCustomerId?: unknown } } }).response.data.verifiedCustomerId;
  return typeof id === 'number' && Number.isInteger(id) && id > 0 ? id : null;
}
