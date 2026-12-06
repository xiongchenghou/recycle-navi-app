import { create } from 'zustand';
import { useScaleStore } from '../hooks/useScaleLive';
import { TRUCK_SESSION_START, truckSessionSee, truckSessionTake, type TruckSession } from '../utils/scaleTruckQuiet';

/**
 * 大秤の上の「今の 1 台」（③ 大王 2026-12-05・D 稿 7BtAJkyZ）。全タブで 1 つ（秤は 1 台）。保存しない（開き直したら空から）。
 * 判断は {@code utils/scaleTruckQuiet}。ここは秤の読み値を見て進めるだけ。
 */
interface TruckSessionState extends TruckSession {
  /** この車をこのタブが 700kg 以上で入れた（truckSessionTakes が認めた取り入れだけ） */
  take: (tabId: string, seq: number) => void;
}

export const useTruckSessionStore = create<TruckSessionState>((set) => ({
  ...TRUCK_SESSION_START,
  take: (tabId, seq) => set((s) => truckSessionTake(s, tabId, seq)),
}));

const pick = (s: TruckSession): TruckSession => ({ owner: s.owner, epoch: s.epoch, zeroSeen: s.zeroSeen, arrivedAt: s.arrivedAt });

// 秤の読み値が変わるたびに 1 回だけ（開単頁が何枚あっても購読は 1 本）
useScaleStore.subscribe((state) => {
  const cur = useTruckSessionStore.getState();
  const next = truckSessionSee(pick(cur), state.both?.truck, Date.now());
  if (next.epoch !== cur.epoch || next.zeroSeen !== cur.zeroSeen) useTruckSessionStore.setState(next);
});

/** 試験用: 最初の姿へ戻す */
export function resetTruckSession(): void {
  useTruckSessionStore.setState({ ...TRUCK_SESSION_START });
}
