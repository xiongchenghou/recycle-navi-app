import type { CounterSession } from '../api/counter';
import { confirmedDetailsRevision } from './printCue';
import { counterIdentityPending } from './counterPendingIdentity';

export interface CounterAutoPrintPreparationInput {
  /** 伝票の種別。受付の種別と違う便は扱わない */
  slipType: string | null | undefined;
  tabId: string;
  activeTabId: string;
  isActive: boolean;
  enabled: boolean;
  activeSessionId: string | null;
  /** 再読込された保存済み伝票の控えではなく、現在このタブが預かるlive受付。 */
  session: CounterSession | null;
  customerId?: number | null;
  plateNo: string;
  savedSlipId?: number | null;
  isDirty: boolean;
  revision: string;
  busy: boolean;
  alreadyPrinted: boolean;
  managementOnly?: boolean;
}

/**
 * 未保存の確認済み便を、共有の保存・收下・署名結び付けへ渡すための印。
 * 印はメモリ内だけ。紙の自動予約は正式伝票への結び付けが済んでから従来の口で取る。
 * 未收下もここでは塞がない: 保存の門が状態を再取得し、本人一致・実署名・保存結果を確かめる。
 */
export function counterAutoPrintPreparationIdentity(input: CounterAutoPrintPreparationInput): string | null {
  const s = input.session;
  // 裏のタブでも準備する（大王 11-08 卡答「走代理的电脑后台也打」）。ただし本人確認の窓が要る受付は、
  // 窓が今の標签の上へ出てしまうので表へ戻るまで待つ（印は返さない＝表へ戻った時に同じ版で始まる）
  const background = !input.isActive || input.tabId !== input.activeTabId;
  if (background && counterIdentityPending(s)) return null;
  if (!s || (s.mode ?? 'PURCHASE') !== input.slipType) return null;
  const sale = s.mode === 'SALE';
  // 買取は收下が保存済みの伝票へ付ける。販売に收下は無いので、保存済みでもまだ付いていなければここで付けに行く
  const alreadyPrepared = !input.isDirty && input.savedSlipId != null && !(sale && s.slipId == null);
  if (!input.enabled || input.busy
    || input.alreadyPrinted || input.managementOnly || alreadyPrepared
    || s.id !== input.activeSessionId || s.pcTabKey !== input.tabId
    // 販売は確認と署名が 1 手（confirmSaleDetails）で、署名の時刻を持たない
    || (!sale && !s.signedAt)
    || (s.plateNo ?? '').trim() !== input.plateNo.trim()
    // 買取: 署名後の档なら確認（COMPLETED）を待たない。確認後の档は従来どおり（判断は counterPrintReadyRevision）
    || confirmedDetailsRevision(s) !== input.revision) return null;
  // 別の正式伝票から拾った控えは、新規にも別伝票にも使わない。
  if (s.slipId != null && s.slipId !== input.savedSlipId) return null;
  const customerId = s.partyConfirmedCustomerId ?? s.customerId;
  if (input.customerId != null && customerId != null && input.customerId !== customerId) return null;
  if (s.receptionMode === 'CORPORATE_QUICK' && (input.customerId == null || customerId !== input.customerId)) return null;
  return JSON.stringify([s.id, input.revision]);
}

/**
 * いま準備を走らせてよいか。同じ受付・同じ版は 1 回だけ（失敗を繰り返さない）。
 * 例外は「収下を待って止まった」だけの回: 収下が済んだら、もう一度だけ試す（本番 65444・2026-11-25）。
 */
export function counterAutoPrintPreparationDue(identity: string, attempted: ReadonlySet<string>,
  waitingForCollect: ReadonlySet<string>, collected: boolean): boolean {
  return !attempted.has(identity) || (collected && waitingForCollect.has(identity));
}

/**
 * 止まった準備を「収下の後にもう一度だけ試す」待ちに入れてよいか。
 * 🔴 試し直しの回では二度と入れない。収下が済んでも後端が「待ち」を返し続ける受付（住所が空の老客等）で、
 *    失敗 → 待ち → 失敗 が間を置かずに回り続けるため（A 審査 2026-11-25）。
 */
export function counterAutoPrintRetriesAfterCollect(firstAttempt: boolean, waitedReceiptId: string | null, receiptId: string): boolean {
  return firstAttempt && waitedReceiptId === receiptId;
}
