import type { CounterSession } from '../api/counter';
import type { SlipTabState } from '../types';
import { parseIdentityResolution } from './counterIdentityResolution';
import { counterDocumentChoiceBlocksSave, counterProfileChoiceWaitsForCustomer, counterVerifiedCustomerConflict } from './counterKnownCustomerBinding';

/**
 * 🔴 客が iPad で確認し終えたら（送信済み＝COMPLETED）、「受け取る」を押さなくても自動で受け取る
 * （大王 2026-09-27 11:2x 問答卡「去掉『受け取る』，客人确认完自动收下」・Q-20260927-03）。
 * 受け取ると署名と申告がこの伝票へ結び付く（押し忘れると署名の無い紙が刷られる —— 本番で 10 枚中 4 枚）。
 *
 * <p>⚠️ 異常は自動で通さない（人に見せる）: 証件が選んだ顧客と別の人を指す（G6）・複数に当たる。
 * そのときは従来どおり受付条の「受け取る」を人が押す。</p>
 *
 * @return COLLECT＝いま受け取る／HOLD＝異常なので人に見せる／NONE＝受け取る物が無い
 */
export function counterAutoCollect(session: CounterSession | null | undefined, tab: SlipTabState | undefined):
  'COLLECT' | 'HOLD' | 'NONE' {
  if (!session || !tab) return 'NONE';
  if (tab.slipType === 'SALE' || session.mode === 'SALE') return 'NONE';
  if (session.collectedAt) return 'NONE';
  /* 🔴 受け取りの条件は「署名が済んだ」こと（大王 2026-10-07 Q-20261007-15「客人签字以后…自动收下就行了」）。
     明細の確認（COMPLETED）は別の話で、条件に並べない。後端 collect() は署名の行が在れば IN_PROGRESS でも受け取る。
     ⚠️ 法人の確認済み申告は、刷る時機が「確認後」の档なら従来どおり明細確認の完了（COMPLETED）まで待つ。
     「署名後」の档では法人も署名で受け取る（大王 2026-11-24 問答卡「法人也一起改」）—— 受け取らないと署名の無い紙になる。 */
  const signed = !!session.signedAt;
  if (!(session.status === 'COMPLETED' || (session.status === 'IN_PROGRESS' && signed))) return 'NONE';
  if (session.partyProfileConfirmed && session.status !== 'COMPLETED' && session.printTrigger !== 'SIGNED') return 'NONE';
  if (session.pcTabKey !== tab.id) return 'NONE';
  /* 🔴 「複数に当たる」ときだけ人に見せる（人が選ぶ物がある時）。証件を読めず候補が 0 件（＝選ぶ物が無い）／操作員が既に客を選んで
     いる（pickedCustomerId がこのタブの客）なら止めない —— 止めても人に判断材料が無く、「収下」を押させるだけになる
     （大王 2026-10-08「为什么非要逼我按收下按钮」。署名が済んだら自動で収下するのが裁定）。 */
  const resolution = parseIdentityResolution(session.identityResolution);
  if (!session.partyProfileConfirmed && resolution?.outcome === 'AMBIGUOUS') {
    const pickedByOperator = resolution.pickedCustomerId != null && resolution.pickedCustomerId === tab.customerId;
    if (resolution.candidates.length >= 2 && !pickedByOperator) return 'HOLD';
  }
  if (!session.partyProfileConfirmed && counterVerifiedCustomerConflict(session, tab) != null) return 'HOLD';
  return 'COLLECT';
}

/**
 * 保存の前に収下を済ませるべきか（本番 65444・2026-11-25）: 保存を止めている理由が「資料の受け取り待ち」で、
 * その受け取りが人の判断の要らない自動のもの（COLLECT）のとき。人に見せる物（HOLD）・未署名は従来どおり門に任せる。
 */
export function counterSaveCollectsFirst(session: CounterSession, tab: SlipTabState | undefined): boolean {
  return !!tab && (session.slipId == null || session.slipId === tab.savedSlipId)
    && counterDocumentChoiceBlocksSave(session, tab) && counterProfileChoiceWaitsForCustomer(session)
    && !!session.signedAt && counterAutoCollect(session, tab) === 'COLLECT';
}

/**
 * 🔴 いま刷ると、客の署名がこの伝票に結ばれないまま紙になるか（Q-20260927-03・`counterSignatureStranded` を印刷の前へ）。
 * 署名は「受け取る」で初めて伝票へ結ばれる。署名済みで未受取のまま刷ると、紙の「ごサイン」欄が空になる。
 *
 * <p>⚠️ 保存前でも true（印刷は保存してから刷るので、保存済みかは問わない）。
 * ⚠️ 期限切れ・取消の受付は後端が受け取りを断る —— 止めると出口が無いので止めない。</p>
 */
export function counterPrintWouldStrandSignature(session: CounterSession | null | undefined, tabId: string): boolean {
  if (!session || session.pcTabKey !== tabId) return false;
  if (session.mode === 'SALE') return false;
  if (session.collectedAt || !session.signedAt) return false;
  return session.status === 'IN_PROGRESS' || session.status === 'COMPLETED';
}
