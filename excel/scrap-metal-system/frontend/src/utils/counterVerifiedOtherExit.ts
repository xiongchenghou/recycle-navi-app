/**
 * 「保存していません：iPad で読んだ証件は別の登録客と一致しました」の赤帯に<b>出口のボタン</b>を出すか。
 *
 * <p>2026-09-26 大王の裁定（開単の新形態）: 手で選んだ客と、証件で一意に確かめた客（ONE）が別人なら保存を止める。
 * 止めるのは以前からある（1.3 独審 HOLD 0feb）が、赤い字だけで<b>次に何を押せばよいかが無かった</b>
 * （護欄には出口を）。出口は 2 つ: 証件の方に切り替える／選び直す。</p>
 *
 * <p>出すのは、赤帯が今まさにその理由で出ていて、しかもタブの客がまだ証件の方になっていないときだけ。
 * 客が変わる・他の入力をする と赤帯は消える（store が hasError を下ろす）ので、ボタンも一緒に消える。</p>
 */
export interface VerifiedOtherExit {
  /** 証件で確かめた方の顧客番号 */
  customerId: number;
}

export function shouldOfferVerifiedOtherExit(
  tab: { hasError?: boolean; customerId?: number | null } | undefined,
  exit: VerifiedOtherExit | null,
): boolean {
  if (!tab?.hasError || !exit) return false;
  return tab.customerId !== exit.customerId;
}

/**
 * ② 証件の方へ替えた知らせ（大王 2026-09-27 00:4x「自动改挂证件上的人，提醒一下」）。
 * 替えた先の顧客が今もタブの客であるあいだだけ出す —— 操作員がさらに選び直したら消える。
 */
export interface VerifiedSwitchNotice {
  /** 替えた先（証件で確かめた方） */
  customerId: number;
  /** 選んでいた方の名前 */
  from: string;
  /** 証件の方の名前 */
  to: string;
}

export function verifiedSwitchNoticeFor(
  notice: VerifiedSwitchNotice | null,
  tabCustomerId: number | null | undefined,
): VerifiedSwitchNotice | null {
  if (!notice || tabCustomerId == null || notice.customerId !== tabCustomerId) return null;
  return notice;
}
