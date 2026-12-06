import { describe, it, expect, beforeEach } from 'vitest';
import { useSlipTabStore } from './useSlipTabStore';

describe('markInitialized（下書きが無い初回訪問）', () => {
  beforeEach(() => { useSlipTabStore.setState({ initialized: false }); });

  it('下書きが無くても initialized を true にできる（外場標签の輪詢はこれを待つ）', () => {
    expect(useSlipTabStore.getState().initialized).toBe(false);
    useSlipTabStore.getState().markInitialized();
    expect(useSlipTabStore.getState().initialized).toBe(true);
  });

  it('いま開いているタブには触れない', () => {
    const before = useSlipTabStore.getState().tabs;
    useSlipTabStore.getState().markInitialized();
    expect(useSlipTabStore.getState().tabs).toBe(before);
  });
});
