import type { TranslationKey } from '../i18n/types';
import type { CounterPrimaryReason } from './counterNextAction';
import { counterProfileFixReasonKey, type CounterProfileFieldKind } from './counterFlow';

/**
 * 灰色の釦は理由を言う（/evolve OCR 受付 v1 C1・大王 2026-11-02 問答卡）。
 *
 * <p>以前は確認頁の主釦が「係員の確認待ち」で灰色になっても一字も言わず、販売の確定釦は
 * 押せない間<b>行ごと隠れていた</b>（出たり消えたりで下の行が跳ねる・裁定 111）。
 * ここは「最初に欠けている 1 つ」だけを返す純関数で、置き場は釦の上の予約の 1 行
 * （{@code CounterNextAction} の席）か、釦の下の予約枠。門（止める・止めない）は変えない（裁定 1）。</p>
 *
 * <p>理由を返さない便: 打っている最中（鍵盤が開いている）・送信中 —— 一瞬で戻るので言うと瞬く。
 * 厳格でない便の「お名前がまだです」は<b>釦の字そのもの</b>が言っている（2026-10-11 の形）ので重ねない。</p>
 */
export function counterProfileOkReason(v: {
  strict: boolean;
  canGo: boolean;
  fix: readonly CounterProfileFieldKind[];
  invoicePending: boolean;
  /** 係員（PC）の確認待ち: 証件の選択・会社の設定・申告の復元がまだ */
  staffPending: boolean;
  /** 打っている最中・送信中 */
  transient: boolean;
}): CounterPrimaryReason | null {
  if (v.transient) return null;
  if (!v.canGo) {
    return v.strict ? { key: counterProfileFixReasonKey(v.fix), tone: 'fix', params: { count: v.fix.length } } : null;
  }
  if (v.invoicePending) return { key: 'counterTablet.invoice.gate', tone: 'todo' };
  if (v.staffPending) return { key: 'counterTablet.wait.title', tone: 'wait' };
  return null;
}

/**
 * 販売の「確定する」の下の 1 行。押せないとき＝明細がまだ（係員が入れている）。
 * 押せるとき＝「内容が違うときは係員に」。確定した後は何も出さない（枠は残る）。
 */
export function saleConfirmLine(v: { confirmed: boolean; canConfirm: boolean; hasItems: boolean; withdrawn?: boolean }):
  { key: TranslationKey; tone: 'wait' | 'note' | 'staff' } | null {
  if (v.confirmed) return null;
  if (!v.canConfirm) return counterDetailsWaiting(v.withdrawn);
  return v.hasItems ? { key: 'counterTablet.sale.askStaff', tone: 'note' } : null;
}

/**
 * PC の「強制終了して再スキャン」が灰色のときの 1 行（C1）。条件は 6 つ（送信中・読み込み中・前回の結果が不明・
 * 担当でも管理者でもない・伝票を選んでいない／やり直せない伝票・選んだ伝票のタブが前に出ていない）。
 * 送信中・読み込み中は一瞬で戻るので言わない。先に直せるものから 1 つだけ。
 */
export function forceRestartReason(v: {
  transient: boolean;
  uncertain: boolean;
  mayManage: boolean;
  orderChosen: boolean;
  orderRestartable: boolean;
  orderActive: boolean;
}): TranslationKey | null {
  if (v.transient) return null;
  if (v.uncertain) return 'counterRecovery.reason.uncertain';
  if (!v.mayManage) return 'counterRecovery.reason.notOwner';
  if (!v.orderChosen) return 'counterRecovery.reason.chooseOrder';
  if (!v.orderRestartable) return 'counterRecovery.reason.orderLocked';
  if (!v.orderActive) return 'counterRecovery.reason.orderNotActive';
  return null;
}

/**
 * 明細がまだ無いときの字（明細の頁の見出しの隣と「確定する」の上・販売の頁も同じ）。
 * 係員が送った明細を撤回した後は、同じ席の字だけを橙の「係員が明細を直しています」へ替える
 * （大王 2026-11-25 問答卡「D 确认前随时撤回」・D 稿 CgHQss8S ①・行は足さない＝111）。
 */
export function counterDetailsWaiting(withdrawn: boolean | null | undefined):
  { key: 'counterTablet.details.waiting' | 'counterTablet.details.withdrawn'; tone: 'wait' | 'staff' } {
  return withdrawn ? { key: 'counterTablet.details.withdrawn', tone: 'staff' } : { key: 'counterTablet.details.waiting', tone: 'wait' };
}
