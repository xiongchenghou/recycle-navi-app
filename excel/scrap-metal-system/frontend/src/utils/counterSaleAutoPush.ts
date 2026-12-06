/**
 * 販売の明細を iPad へ自動で送るか・いつ送るか（大王 2026-10-14 問答卡・草稿 Vx59ziiGo6YSrnS2BavGoV ②）。
 *
 * <p>「明細を送る」を押し忘れると、客の iPad は「係員が入力しています」のまま止まる。だから販売は
 * <b>OCR 送信と同時に送り</b>、その後 PC で直したら<b>手を止めて {@link SALE_AUTO_PUSH_IDLE_MS} で送り直す</b>
 * （客は新しい版・新しい合計で確認し直す —— 同じ版でしか確認が効かない規則はそのまま）。</p>
 *
 * <p>🔴 <b>買取は変えない。</b>09-27 の「自動で送る作りにしない」は販売に限って覆った（RULINGS 92 行）。
 * 「明細を送る」釦は残す（すぐ送りたいとき・自動が失敗したとき）。</p>
 *
 * @returns 送るまで待つ ms。送らないなら null
 */
export const SALE_AUTO_PUSH_IDLE_MS = 2000;

export function saleAutoPushDelay(input: {
  slipType: string | null | undefined;
  /** 拆単 B2 の買取で、署名前の受付か（客は署名の前に自分の分を見る・裁定 194〔仮番〕） */
  splitReceipt?: boolean;
  /** いま開いている受付（無ければ null） */
  sessionId: string | null;
  /** 受付が明細を受けられる状態か（`resolveCounterStripFace(...).canPushDetails`） */
  canPush: boolean;
  /** 客の切り替えで隔離された受付 */
  managementOnly: boolean;
  /** 見せる明細が在るか（`resolveCounterPushDetails(...).ready`） */
  gateReady: boolean;
  /** 後端が持っている送信済みの版（送っていなければ null） */
  sentRevision: string | null;
  currentRevision: string;
  /** この画面で最後に自動送信を試みた受付と版。失敗しても同じ版では繰り返さない */
  attempted: { sessionId: string; revision: string } | null;
  /** 係員が明細を撤回したまま（大王 2026-11-25）。直している途中の版をすぐ送らない —— 手を止めて 2 秒で送る */
  withdrawn?: boolean;
}): number | null {
  if ((input.slipType !== 'SALE' && !input.splitReceipt) || !input.sessionId || input.managementOnly) return null;
  if (!input.canPush || !input.gateReady) return null;
  if (input.sentRevision === input.currentRevision) return null;
  if (input.attempted?.sessionId === input.sessionId && input.attempted.revision === input.currentRevision) return null;
  if (input.withdrawn) return SALE_AUTO_PUSH_IDLE_MS;
  return input.sentRevision == null || input.sentRevision === '' ? 0 : SALE_AUTO_PUSH_IDLE_MS;
}
