import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useNoIdCueStore } from './useNoIdCueStore';

const tabs = [{ id: 't1', customerName: '小林' }];
const requests = [{ sessionId: 's1', pcTabKey: 't1', recommended: 'CUSTOMER_INPUT', storedCopy: false }];

beforeEach(() => {
  vi.useRealTimers();
  useNoIdCueStore.setState({ cards: [], dismissed: new Set(), soundLocked: false, pending: null });
});

describe('useNoIdCueStore', () => {
  it('道を選ぶと札は下ろし、その受付の受付条が 1 回だけ受け取る', () => {
    useNoIdCueStore.getState().sync(requests, tabs);
    useNoIdCueStore.getState().choose('s1', 'OPERATOR_INPUT');

    expect(useNoIdCueStore.getState().cards).toEqual([]);
    expect(useNoIdCueStore.getState().take('s9')).toBeNull();
    expect(useNoIdCueStore.getState().take('s1')).toBe('OPERATOR_INPUT');
    expect(useNoIdCueStore.getState().take('s1')).toBeNull();
    // 下ろした札は次の輪詢でも戻らない
    expect(useNoIdCueStore.getState().sync(requests, tabs)).toBe(0);
  });

  it('読み直すは頼みを置かない（OCR は読み取り画面のまま）', () => {
    useNoIdCueStore.getState().sync(requests, tabs);
    useNoIdCueStore.getState().choose('s1', 'RETRY');
    expect(useNoIdCueStore.getState().pending).toBeNull();
    expect(useNoIdCueStore.getState().cards).toEqual([]);
  });

  it('古い頼みは受け取っても何もしない', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-17T10:00:00+09:00'));
    useNoIdCueStore.getState().choose('s1', 'CUSTOMER_INPUT');
    vi.setSystemTime(new Date('2026-10-17T10:01:00+09:00'));
    expect(useNoIdCueStore.getState().take('s1')).toBeNull();
    expect(useNoIdCueStore.getState().pending).toBeNull();
  });
});
