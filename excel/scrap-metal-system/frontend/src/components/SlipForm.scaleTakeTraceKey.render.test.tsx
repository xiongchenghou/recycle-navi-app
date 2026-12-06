// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import type { ScaleBoth, ScaleOne } from '../api/scale';

const scale = vi.hoisted(() => ({
  status: vi.fn(),
  wait: vi.fn(),
  take: vi.fn(),
  discard: vi.fn(),
}));
/** 軌跡へ載った使い方の記録。鍵を渡さない記録（＝今見えているタブ）は 'VISIBLE' */
const traced = vi.hoisted(() => [] as { key: string; name: string; meta?: Record<string, unknown> }[]);
vi.mock('../api/scale', () => ({ scaleApi: scale }));
vi.mock('../hooks/usePcTrace', async (orig) => {
  const real = await orig<typeof import('../hooks/usePcTrace')>();
  return {
    ...real,
    getPcTrace: (key?: string) => ({
      milestone: (name: string, meta?: Record<string, unknown>) => { traced.push({ key: key ?? 'VISIBLE', name, meta }); },
      setContext: () => undefined,
      markOcrFilled: () => undefined,
      block: () => undefined,
      endTrace: () => undefined,
    }),
  };
});
vi.mock('../hooks/useCustomerNameWidth', () => ({ useCustomerNameWidth: () => 400 }));
vi.mock('../hooks/useScannerAgentStatus', () => ({ useScannerAgentStatus: () => null }));
vi.mock('../hooks/useIdDocumentStatus', () => ({ useIdDocumentStatus: () => ({ status: null, loading: false, reload: vi.fn() }) }));
vi.mock('../hooks/useSurnameSuggest', () => ({ useSurnameSuggest: () => [] }));
vi.mock('../api/notificationSettings', () => ({ notificationSettingsApi: { channelStatus: () => new Promise(() => {}) } }));
vi.mock('./slip/SlipPhotoPanel', () => ({ default: () => null }));
vi.mock('./customer/IdScanLauncher', () => ({ default: () => null }));
vi.mock('./customer/IdScanTray', () => ({ default: () => null }));
vi.mock('./customer/InvoiceRegistrationPicker', () => ({ default: () => null }));
vi.mock('./ProductSelector', () => ({ default: () => null }));
vi.mock('./RemarkDropdown', () => ({ default: () => null }));
vi.mock('./CustomerSearchDropdown', () => ({ default: () => null }));
import SlipForm from './SlipForm';

const off: ScaleOne = { enabled: false, connected: false, value: null, stable: false, seq: null, taken: false, ageMs: null, step: null };
const truck: ScaleOne = { enabled: true, connected: true, value: 5620, stable: true, seq: 7, taken: false, ageMs: 100, step: 10 };
const both: ScaleBoth = { token: 'b:1', small: off, truck };

const store = () => useSlipTabStore.getState();
let tabA: string;
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });

beforeEach(() => {
  traced.length = 0;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  useSlipTabStore.setState({ defaultItemRows: 3 });
  useSlipTabStore.setState({ tabs: [], tabOrder: [], activeTabId: '' });
  store().addTab();
  tabA = store().activeTabId;
  scale.status.mockReset(); scale.wait.mockReset(); scale.take.mockReset();
  scale.discard.mockReset(); scale.discard.mockResolvedValue({ ok: true, released: true });
  scale.status.mockResolvedValue(both);
  scale.wait.mockReturnValue(new Promise(() => {}));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/**
 * A #1471 意見 1（変異 M8）: 取り入れの結果（SCALE_TAKE）は<b>押した時の伝票の軌跡</b>へ。
 * 応答を待つ間にタブを替えた・同じタブの開単の回が変わっても、結果は元の軌跡へ載る（Codex P2 の誤帰属を戻さない）。
 * usageTrace.test の静的な番（鍵を先に決める形）と別に、画面を通した経路で守る。
 */
describe('大秤の取り入れの記録は押した時の鍵へ（A #1471 M8）', () => {
  it('応答待ちの間に別タブへ移り、元のタブの回が変わっても、SCALE_TAKE は押した時の鍵へ 1 件', async () => {
    store().updateTabItem(tabA, 0, { productName: '合成鉄' });
    store().updateTabFields(tabA, { plateNo: '0428' });
    const pressedKey = `${tabA}#${store().getTab(tabA)!.createdAt}`;
    render(<SlipForm tabId={tabA} products={[]} operators={[]} isActive />);
    await flush();

    let answer: (v: unknown) => void = () => undefined;
    scale.take.mockReturnValueOnce(new Promise((r) => { answer = r; }));
    fireEvent.keyDown(window, { key: 'F9', shiftKey: true });
    await flush();
    expect(scale.take).toHaveBeenCalledTimes(1);
    expect(traced.filter((e) => e.name === 'SCALE_TAKE')).toEqual([]);

    // 応答の前に: 別のタブを開いて前へ出す・元のタブの開単の回（createdAt）も変える
    act(() => {
      store().addTab();
      useSlipTabStore.setState((s) => ({ tabs: s.tabs.map((t) => (t.id === tabA ? { ...t, createdAt: t.createdAt + 60_000 } : t)) }));
    });
    expect(store().activeTabId).not.toBe(tabA);
    await act(async () => { answer({ ok: true, code: 'OK', value: 5620, seq: 7, takeId: 41 }); });
    await flush();

    const takes = traced.filter((e) => e.name === 'SCALE_TAKE');
    expect(takes).toEqual([{ key: pressedKey, name: 'SCALE_TAKE', meta: expect.objectContaining({ via: 'shiftF9', source: 'truck', ok: true }) }]);
    expect(store().getTab(tabA)!.items[0].grossWeight).toBe('5620');
  });
});
