import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ScaleBoth, ScaleOne } from '../api/scale';
import { useScaleStore } from '../hooks/useScaleLive';
import { resetTruckSession, useTruckSessionStore } from './useTruckSessionStore';

/** ③ 大秤の上の「今の 1 台」（大王 2026-12-05 D 稿 7BtAJkyZ）。秤の読み値を見て進むだけ・全タブで 1 つ */
const truck = (over: Partial<ScaleOne> = {}): ScaleOne => ({
  enabled: true, connected: true, value: 0, stable: true, seq: 1, taken: false, ageMs: 100, step: 10, ...over,
});
const feed = (over: Partial<ScaleOne>) => {
  const both: ScaleBoth = { token: 't', small: truck({ enabled: false }), truck: truck(over) };
  useScaleStore.getState().set(both);
};
const session = () => {
  const { owner, epoch, zeroSeen, arrivedAt } = useTruckSessionStore.getState();
  return { owner, epoch, zeroSeen, arrivedAt };
};

describe('useTruckSessionStore', () => {
  beforeEach(() => { useScaleStore.getState().set(null); resetTruckSession(); });
  afterEach(() => { useScaleStore.getState().set(null); resetTruckSession(); });

  it('秤が 0 へ戻って次の車が載ると番号が進み、前の持ち主を忘れる', () => {
    feed({ value: 3560, seq: 2 });
    useTruckSessionStore.getState().take('tab-304', 2);
    expect(session().owner).toEqual({ tabId: 'tab-304', seq: 2 });
    // 開いた時に既に載っていた車は 0 を見るまで同じ車
    feed({ value: 3570, seq: 3 });
    expect(session()).toMatchObject({ epoch: 0, owner: { tabId: 'tab-304', seq: 2 } });
    feed({ value: 0, seq: 4 });
    expect(session()).toMatchObject({ zeroSeen: true, owner: { tabId: 'tab-304', seq: 2 } });
    feed({ value: 1070, seq: 5, stable: false });
    expect(session()).toMatchObject({ epoch: 1, owner: null, zeroSeen: false });
    expect(session().arrivedAt).not.toBeNull();
  });

  it('線が切れても別の車にしない', () => {
    feed({ value: 0, seq: 1 });
    feed({ connected: false, value: null, seq: null });
    feed({ value: 0, seq: 2 });
    expect(session()).toMatchObject({ epoch: 0, zeroSeen: true });
  });

  it('試験用の reset で最初の姿へ戻る', () => {
    feed({ value: 0 });
    feed({ value: 3560 });
    useTruckSessionStore.getState().take('a', 1);
    resetTruckSession();
    expect(session()).toEqual({ owner: null, epoch: 0, zeroSeen: false, arrivedAt: null });
  });
});
