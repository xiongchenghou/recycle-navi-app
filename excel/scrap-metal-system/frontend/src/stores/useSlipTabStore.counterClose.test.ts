// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { useSlipTabStore } from './useSlipTabStore';
import { useCounterDeviceStore } from './useCounterDeviceStore';
const store = () => useSlipTabStore.getState();
beforeEach(() => { useCounterDeviceStore.setState({ state: null, dispatch: null }); store().closeAllTabs(); });
describe('受付を終える前にタブを失わないstoreの最終防護', () => {
  it.each(['single', 'others', 'all'])('%sでも占用タブを直接削除しない', method => {
    const held = store().activeTabId; store().updateTabFields(held, { plateNo: '0', customerName: '共用車号の客' });
    store().addTab(); const current = store().activeTabId;
    useCounterDeviceStore.setState({ state: { readiness: 'READY', live: { pcTabKey: held, plateNo: '0' } }, dispatch: { deviceId: 'ipad-A', testMode: true } });
    if (method === 'single') store().closeTab(held); else if (method === 'others') store().closeOtherTabs(current); else store().closeAllTabs();
    expect(store().getTab(held)?.customerName).toBe('共用車号の客');
  });
  it('占用していない通常タブは従来通り即時に閉じる', () => {
    const id = store().activeTabId; store().addTab(); store().closeTab(id); expect(store().getTab(id)).toBeUndefined();
  });
});
