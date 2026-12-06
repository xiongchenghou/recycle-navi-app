import type { SlipTabState } from '../types';

/**
 * 「保存・印刷・実行」の入口で、<b>保存を試みるか／保存で伝票になったか</b>を決める。
 *
 * <h2>なぜ要るか（2026-09-25 本番・BOARD #13）</h2>
 * <p>受付の身元が決まらない（AMBIGUOUS）まま「印刷・出納帳へ記入」を押すと、保存は
 * <b>下書き</b>に回る（伝票番号は付かない）。それなのに印刷・実行の側は「保存を通った」とみなして
 * 進み、伝票 id が無いので「保存に失敗したため印刷できません」を出していた —— 下書きには
 * 成功しているのに<b>失敗と名乗った</b>。</p>
 * <p>さらに下書き保存は isDirty を下ろすので、もう一度押すと「変更が無い」として保存そのものを
 * 飛ばし、何を直せばよいか（客を選ぶ）を二度と言わなかった —— <b>押しても何も起きない</b>。</p>
 */
type GateTab = Pick<SlipTabState, 'isDirty' | 'savedSlipId' | 'serverDraftId'>;

/**
 * 保存を飛ばしてよいか。<b>下書きのまま伝票になっていないタブは飛ばさない</b>
 * （押すたびに検査をやり直し、足りない物をもう一度言う）。
 * 空の新規タブ（下書きも伝票も無い・未編集）は従来どおり何もしない。
 */
export function canSkipSave(tab: GateTab): boolean {
  if (tab.isDirty) return false;
  return tab.savedSlipId != null || tab.serverDraftId == null;
}

/** 現在の入力が伝票として保存完了したか。旧 id だけでは失敗・途中保存を成功とみなさない。 */
export function saveReachedSlip(tab: Pick<SlipTabState, 'savedSlipId' | 'isDirty' | 'saving' | 'hasError'> | undefined): boolean {
  return tab?.savedSlipId != null && !tab.isDirty && !tab.saving && !tab.hasError;
}
