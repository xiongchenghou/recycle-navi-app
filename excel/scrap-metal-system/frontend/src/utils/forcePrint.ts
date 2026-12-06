import type { SlipTabState } from '../types';
import type { CounterSession } from '../api/counter';
import { canSaveTab, getSlipOverflow, getVisualState, isLockedVisualState } from './slipTabState';
import { findUnreasonableItems } from './slipItemManual';
import { tabSplitIssues } from './slipSplit';

/**
 * 署名なしで強制印刷（大王 2026-10-14「如果因为不知道什么原因不让打印，你得让我强制打印不带签字的，
 * PC 上录什么内容都不用你管的强制打印选项，绝对强制，别再挡营业」）。草稿 D pc-force-print-v1 を問答卡で採用。
 *
 * <p>後端は控え（{@code slips.transaction_profile_choice}）に {@link FORCED_PRINT} の印を付け、受付・署名・認人の門を通さない。
 * 台帳は「未確認・要補完」。紙には何も足さない（署名欄は空白のまま）。</p>
 */
export const FORCED_PRINT = 'FORCED_PRINT';

export function isForcedPrintTab(tab: Pick<SlipTabState, 'transactionProfileChoice'> | null | undefined): boolean {
  return tab?.transactionProfileChoice?.generatedBy === FORCED_PRINT;
}

/**
 * 🔴 強制でも前端の保存の門（performSave）が断る 3 類（上限超え・調整行・拆単の誤り）。
 * 押しても刷れない釦は出口ではないので赤い釦を出さず、赤帯の説明で「どこを直すか」を言う
 * （裁定 92 の続き・大王 11-06 卡答「藏红钮，说明先改内容」）。門を足すときはここも足す。
 */
export type ForcePrintDeadEnd = 'overflow' | 'unreasonable' | 'split';
export function forcePrintDeadEnd(tab: SlipTabState): ForcePrintDeadEnd | null {
  const { weightOverflow, amountOverflow } = getSlipOverflow(tab);
  if (weightOverflow || amountOverflow) return 'overflow';
  if (findUnreasonableItems(tab.items, tab.slipType).length > 0) return 'unreasonable';
  if (tabSplitIssues(tab).length > 0) return 'split';
  return null;
}

/**
 * 赤い「署名なしで強制印刷」を出すか。🔴 <b>止められたときだけ</b>（大王 ②「平时不显示」——跳过签名的捷径にしない）。
 *
 * <p>止められた＝赤帯が出ている、または印刷・保存の門が黙って止めた（{@code blocked}: 署名待ち・受付待ち・草稿へ回した）。
 * 印刷済み・作廃は出さない。品目が無いと刷る物が無いので、そのときも出さない。
 * 🔴 <b>車番・顧客名が空でも出す</b>（灰色で）—— 押せるかは {@link forcePrintNeedsInput}。</p>
 */
export function shouldOfferForcePrint(tab: SlipTabState | null | undefined, blocked: boolean): boolean {
  if (!tab || isLockedVisualState(getVisualState(tab))) return false;
  if (canSaveTab(tab).missing.includes('品目')) return false;
  if (forcePrintDeadEnd(tab)) return false;
  return tab.hasError || blocked;
}

/**
 * 右下の釦の枠を持ち続けるか（裁定 111「押した物だけが変わる」）。釦が出ていた間に行き止まりになったら、
 * 消した釦と同じ幅の枠を行き止まりが直るまで残す —— 左の保存釦が右へ滑らない。
 * 初めから行き止まりなら枠を作らない（何も出ていないのに左の釦を押し出さない）。
 */
export function forcePrintBarHeld(tab: SlipTabState | null | undefined, blocked: boolean, held: boolean): boolean {
  if (shouldOfferForcePrint(tab, blocked)) return true;
  return held && !!tab && !isLockedVisualState(getVisualState(tab)) && forcePrintDeadEnd(tab) != null;
}

/**
 * 🔴 強制印刷の唯一の前提「車番と顧客名が空でないこと」が欠けているか（空・空白だけ。「0」・どんな名前でも埋まっている扱い）。
 * true なら赤い釦は全部灰色で押せず、右下に「車番・顧客名を入れると強制印刷できます」。
 * 大王 2026-10-14「要强制打印的前提是必须有车号，哪怕是0号，必须有客户姓名，哪怕是乱写…只要这两处不为空，就请允许我强制打印」
 * ＋「强制打印时，必须有内容才能强制打印，不然不能强制打印」（枠に入力欄は置かない・画面のいつもの欄で入れる・草稿 D v4）。
 * 後端も同じ前提で断る（車番は `forgetCounterWhenForced`、顧客名は `@NotBlank`）。
 */
export function forcePrintNeedsInput(tab: Pick<SlipTabState, 'plateNo' | 'customerName'> | null | undefined): boolean {
  return !tab?.plateNo?.trim() || !tab?.customerName?.trim();
}

/** 印刷後の一行「⚠ 署名なしで強制印刷しました（HH:MM・担当）」の材料。印が無ければ null */
export function forcedPrintNotice(tab: Pick<SlipTabState, 'transactionProfileChoice'> | null | undefined):
  { time: string; by: string } | null {
  const choice = tab?.transactionProfileChoice;
  if (!choice || choice.generatedBy !== FORCED_PRINT) return null;
  // 後端は JST の LocalDateTime（例 2026-10-14T17:42:13.5）で書く —— 時刻部分だけ読む（時区を足さない）
  const time = /T(\d{2}:\d{2})/.exec(choice.forcedAt ?? '')?.[1] ?? '';
  return { time, by: choice.forcedBy ?? '' };
}

/**
 * 強制印刷の時刻（後端が保存のときに書いた forcedAt・JST の LocalDateTime）を ms へ。読めなければ null。
 * 帯の「戻し中に強制印刷しました HH:MM」と備考の行の時刻を同じにするため（T 実測 10-19 D: 04:31 と 04:32 がずれた）
 */
export function forcedPrintAtMs(tab: Pick<SlipTabState, 'transactionProfileChoice'> | null | undefined): number | null {
  const choice = tab?.transactionProfileChoice;
  if (!choice || choice.generatedBy !== FORCED_PRINT) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(choice.forcedAt ?? '');
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m;
  return Date.UTC(+y, +mo - 1, +d, +h - 9, +mi, +(s ?? 0));   // JST = UTC+9
}

/**
 * 強制印刷の後で受付を終わらせるか（D 草稿の既定・大王採用）: 客がまだ OCR の画面にいる受付だけ終わらせる。
 * 受け取り済み（収下）・終わった受付は触らない。終わらせても署名済みの履歴は後端が残す（{@code cancel} は署名済みの申告を捨てない）。
 */
export function receptionToEndAfterForcedPrint(session: Pick<CounterSession, 'status' | 'collectedAt'> | null | undefined): boolean {
  if (!session || session.collectedAt) return false;
  return session.status === 'PENDING' || session.status === 'IN_PROGRESS' || session.status === 'SUSPENDED';
}
