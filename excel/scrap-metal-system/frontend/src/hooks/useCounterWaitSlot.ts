import { useCallback, useEffect, useState } from 'react';
import { drawSlot, fetchSlotStatus } from '../api/counterSlot';
import { slotFromDraw, slotVisitRecordView, type SlotResult, type SlotTier, type SlotVisitRecordView } from '../utils/counterSlot';

export interface WaitSlotState {
  /** 機械を出すか（設定が閉・販売・受付の終了・通信が落ちた＝出さない） */
  show: boolean;
  /** この受付をもう抽いてあれば、その答え（頁の再読込で同じ結果を見せる） */
  initial: { tier: SlotTier; result: SlotResult } | null;
  /** 右に出す今年の来店記録（裁定 150）。機械と同時に届くので、あとから機械を動かさない。無ければ機械だけ */
  record: SlotVisitRecordView | null;
  /** 拉杆で抽く。OFF・読めない答えは null */
  draw: () => Promise<{ tier: SlotTier; result: SlotResult } | null>;
  /** 抽いたら OFF だった（設定が閉じられた）ので外す */
  hide: () => void;
}

interface Known { sessionId: string; show: boolean; initial: WaitSlotState['initial']; record: SlotVisitRecordView | null }

/**
 * 明細待ちスロットを出すか（大王 2026-11-02「全面推进」・後端 #1235）。
 *
 * <p>明細待ち頁を開いた時に 1 回だけ {@code /perk-lottery/status} を聞く（抽かない）。もう抽いてあれば
 * 同じ答えを {@code /draw} から受け取る（冪等）。🔴 聞けなかったら出さない —— 骨格の表のまま営業を続ける。</p>
 */
export function useCounterWaitSlot(sessionId: string | null, active: boolean): WaitSlotState {
  const [known, setKnown] = useState<Known | null>(null);

  useEffect(() => {
    if (!active || sessionId == null) return;
    let alive = true;
    const settle = (show: boolean, initial: Known['initial'] = null, record: Known['record'] = null) => {
      if (alive) setKnown({ sessionId, show, initial, record });
    };
    void (async () => {
      try {
        const status = await fetchSlotStatus(sessionId);
        if (!status?.show) return settle(false);
        const record = slotVisitRecordView(status.visitRecord);
        if (!status.drawn) return settle(true, null, record);
        const prior = slotFromDraw(await drawSlot(sessionId));
        settle(prior != null, prior, record);
      } catch {
        settle(false);
      }
    })();
    return () => { alive = false; };
  }, [sessionId, active]);

  const draw = useCallback(async () => (sessionId == null ? null : slotFromDraw(await drawSlot(sessionId))), [sessionId]);
  const hide = useCallback(() => {
    if (sessionId != null) setKnown({ sessionId, show: false, initial: null, record: null });
  }, [sessionId]);

  const mine = known != null && known.sessionId === sessionId ? known : null;
  return { show: active && (mine?.show ?? false), initial: mine?.initial ?? null, record: mine?.record ?? null, draw, hide };
}
