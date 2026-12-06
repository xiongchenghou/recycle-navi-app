import type { CounterResidentWait } from '../api/counter';

/**
 * 「iPad がまだ前のお客様のままです（記入待ち）」の札（/evolve OCR 受付 v1・裁定 181 ②・大王 11-02 問答卡）。
 *
 * <p>客が確認した明細は PC が閉じるまで iPad に出たまま（裁定 66）で、時間では戻らない。
 * 5 分たったかは<b>後端が JST の時計で</b>決めて、過ぎたときだけ {@code residentWait} を載せる ——
 * ここは PC の時計で数え直さない（PC の時計がずれていても札の出る時刻が狂わない）。</p>
 *
 * <p>跳べるのはこの PC に開いているタブだけ（別の PC・閉じたタブなら「開く」は出さない）。
 * その場合も「iPad を待機へ戻す」は札に出す —— 2026-11-07 に釦の無い札で次の客を渡せなくなった（`guard-must-offer-an-exit`）。</p>
 */
export interface ResidentWaitCard {
  sessionId: string;
  /** 跳ぶ先。この PC に無ければ null */
  tabKey: string | null;
  plateNo: string | null;
  minutes: number;
}

export function residentWaitCard(
  wait: CounterResidentWait | null | undefined,
  openTabIds: readonly string[],
): ResidentWaitCard | null {
  if (!wait?.sessionId) return null;
  const tabKey = wait.pcTabKey && openTabIds.includes(wait.pcTabKey) ? wait.pcTabKey : null;
  return { sessionId: wait.sessionId, tabKey, plateNo: wait.plateNo ?? null, minutes: Math.max(0, wait.waitedMinutes ?? 0) };
}
