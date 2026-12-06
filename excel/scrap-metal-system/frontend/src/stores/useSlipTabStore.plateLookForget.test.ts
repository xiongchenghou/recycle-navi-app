// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { useSlipTabStore } from './useSlipTabStore';
import { useCounterDeviceStore } from './useCounterDeviceStore';
import { keepPlateLook, keptPlateLook, resetKeptPlateLooks } from '../utils/plateLookKept';

/**
 * #1933 A 審 R1: 同じタブを次の客に使い直す・閉じるときは「看车牌」の答えを捨てる。
 * 残すと前の車の小窓が次の客の伝票の上に戻り、「填入」で別の客が結ばれる。番号は架空。
 */
const store = () => useSlipTabStore.getState();
const FULL = { id: 'a1', state: 'FULL' as const, plateNo: '1234', cameras: [] };

beforeEach(() => {
  useCounterDeviceStore.setState({ state: null, dispatch: null });
  store().closeAllTabs();
  resetKeptPlateLooks();
});

describe('タブを使い直す・閉じると看车牌の答えを捨てる', () => {
  it('🔴 保存後の新規（resetTabToNew）', () => {
    const id = store().activeTabId;
    keepPlateLook(id, FULL);
    store().resetTabToNew(id, '担当');
    expect(keptPlateLook(id)).toBeNull();
  });

  it('🔴 閉じる・他を閉じる・全部閉じる', () => {
    const a = store().activeTabId;
    store().addTab(); const b = store().activeTabId;
    store().addTab(); const c = store().activeTabId;
    [a, b, c].forEach((id) => keepPlateLook(id, FULL));
    store().closeTab(a);
    expect(keptPlateLook(a)).toBeNull();
    store().closeOtherTabs(c);
    expect(keptPlateLook(b)).toBeNull();
    expect(keptPlateLook(c), '残すタブの答えは捨てない').not.toBeNull();
    store().closeAllTabs();
    expect(keptPlateLook(c)).toBeNull();
  });
});
