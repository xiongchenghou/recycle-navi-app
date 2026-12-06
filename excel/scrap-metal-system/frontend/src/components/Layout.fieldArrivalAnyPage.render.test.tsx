// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Layout from './Layout';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { useCompanySettingsStore } from '../stores/useCompanySettingsStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useFieldArrivalStore } from '../stores/useFieldArrivalStore';
import { useFieldOrderLinkStore } from '../stores/useFieldOrderLinkStore';
import { todayJst } from '../hooks/useFieldOrderTabs';
import { SHIFT, WORK, shiftsFixture, snapshotFixture } from '../utils/fieldSharedWorkSnapshot.fixtures';
import { DRAFT_EPOCH } from '../utils/draftStorage';
import { DEFAULT_NAV_ORDER } from '../navPrefs';

/**
 * 🔴 開単頁の外（現金日結など・F5 直後を含む）でも外場の来場の札と「チン」が出る（大王 2026-10-17 問答卡「修」）。
 *
 * <p>以前は外場の輪詢が開単頁の中にしか無く、/cash に居る間は来場を拾わなかった —— 札は Layout に在るのに、
 * 開単頁へ戻って初めて出た。署名到着の札（#896）と同じく、どの頁でも出す。</p>
 */
const chime = vi.hoisted(() => vi.fn(() => 'played'));
vi.mock('../utils/arrivalChime', () => ({ playArrivalChime: chime }));
const get = vi.hoisted(() => vi.fn(async () => ({ status: 200, data: {} })));
vi.mock('../api/client', () => ({ default: { get, post: vi.fn(async () => ({ data: {} })) } }));
const getAll = vi.hoisted(() => vi.fn());
vi.mock('../api/products', () => ({ productApi: { getAll } }));
const fieldApi = vi.hoisted(() => ({
  shifts: vi.fn(), context: vi.fn(), list: vi.fn(), snapshot: vi.fn(), registerPcTab: vi.fn(),
}));
vi.mock('../api/fieldSharedWork', async (orig) => ({ ...await orig<typeof import('../api/fieldSharedWork')>(), fieldSharedWorkApi: fieldApi }));
vi.mock('./PageTransition', () => ({ default: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('./MobileBottomNav', () => ({ default: () => null }));
vi.mock('./ShortcutHelpOverlay', () => ({ default: () => null }));
vi.mock('../hooks/useTrackFit', () => ({ useTrackFit: (n: number) => ({ trackRef: { current: null }, count: n }) }));

const mem = new Map<string, string>();
const work = {
  ...snapshotFixture().result.kernel.result.summary, workId: WORK, callDate: todayJst(), callNumber: 3,
  lifecycle: 'open', epoch: 1, seq: 5, plate: { number: '8', region: '相模', class: '300', kana: 'さ' },
};
const snap = {
  workId: WORK, atCursor: { epoch: 1, seq: 5 },
  fieldState: { fieldPart: { status: 'complete', version: 2, changedAtCursor: { epoch: 1, seq: 1 } }, sourceStates: [] },
  readingSources: [{ readingId: 'r1', sourceStatus: 'AUTHORITATIVE', recordedSource: { productId: '7', grossDecimal: '7.0', deductionDecimal: '0' } }],
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  mem.clear();
  sessionStorage.clear();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear(),
  });
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  const f = shiftsFixture();
  fieldApi.shifts.mockResolvedValue({ ...f, items: f.items.map((s) => ({ ...s, mode: 'LIVE' as const })) });
  fieldApi.list.mockResolvedValue({ items: [work], nextToken: null });
  fieldApi.snapshot.mockResolvedValue(snap);
  getAll.mockResolvedValue({ data: [{ id: 7, name: '鉄くず', dustRate: 5, unitPrice: 30 }] });
  fieldApi.registerPcTab.mockResolvedValue({ wireVersion: 'field-pc-tab/1', workId: WORK, registered: true });
  sessionStorage.setItem(`field-viewer/1:7:LIVE:${SHIFT}`, JSON.stringify({ deviceKey: 'pc_key' }));
  useLayoutStore.setState({ position: 'top', collapsed: false, pinned: true, resolvedTheme: 'light', locale: 'ja-JP', collapsedNavAreas: [], navPrefs: { order: DEFAULT_NAV_ORDER } });
  useAuthStore.setState({ role: 'OPERATOR', operatorId: 7, token: 't', isAuthenticated: true, operatorName: 'Preview' });
  useCompanySettingsStore.setState({ settings: { companyName: '青葉金属', logoImage: '' } });
  // 頁を読み込んだ直後: 帳簿は空の 1 枚・まだ下書きから戻していない
  useSlipTabStore.getState().closeAllTabs();
  useSlipTabStore.setState({ initialized: false });
  useFieldArrivalStore.setState({ cards: [] });
  useFieldOrderLinkStore.setState({ status: 'off', products: null });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

async function ticks(n = 10) {
  for (let i = 0; i < n; i++) await act(async () => { await vi.advanceTimersByTimeAsync(100); });
}
function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/cash" element={<div>Cash page</div>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

describe('🔴 開単頁の外でも外場の来場の札が出る', () => {
  it('/cash で F5 した直後（下書きなし）でも、来場のタブが裏に足され、札が出て「チン」が 1 回鳴る', async () => {
    renderAt('/cash');
    await ticks();
    const tabs = useSlipTabStore.getState().tabs.filter((t) => t.fieldWork);
    expect(tabs).toHaveLength(1);
    expect(tabs[0].items[0]).toMatchObject({ productName: '鉄くず', unitPrice: '30' });   // 品目一覧は自分で読む
    expect(screen.getByTestId('field-arrival-cards').textContent).toContain('8');
    expect(chime).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Cash page')).toBeTruthy();                                   // 頁は勝手に移らない
  });

  it('下書きのタブは残したまま戻し、足した来場のタブも下書きへ保存する（F5 で来場のタブが消えない）', async () => {
    const kept = { ...useSlipTabStore.getState().tabs[0], id: 'kept', plateNo: '1234' };
    mem.set('slip-draft-tabs', JSON.stringify({ tabs: [kept], tabOrder: ['kept'], activeTabId: 'kept', savedAt: Date.now(), epoch: DRAFT_EPOCH }));
    renderAt('/cash');
    await ticks(20);
    const ids = useSlipTabStore.getState().tabs.map((t) => t.id);
    expect(ids).toContain('kept');
    const saved = JSON.parse(mem.get('slip-draft-tabs')!) as { tabs: { id: string; fieldWork?: { workId: string } }[] };
    expect(saved.tabs.map((t) => t.id)).toContain('kept');
    expect(saved.tabs.some((t) => t.fieldWork?.workId === WORK)).toBe(true);
  });

  it('開単頁が渡した品目一覧（頁内で変えた単価）があれば、自分で読んだ一覧より優先して外場のタブに使う', async () => {
    fieldApi.list.mockResolvedValue({ items: [], nextToken: null });
    renderAt('/cash');
    await ticks();                                   // 自分で ¥30 の一覧を読んだ後に
    expect(getAll).toHaveBeenCalledTimes(1);
    act(() => { useFieldOrderLinkStore.setState({ products: [{ id: 7, name: '鉄くず', dustRate: 5, unitPrice: 45 }] as never }); });
    fieldApi.list.mockResolvedValue({ items: [work], nextToken: null });   // 開単頁が ¥45 を渡してから来場
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    await ticks();
    const tab = useSlipTabStore.getState().tabs.find((t) => t.fieldWork);
    expect(tab?.items[0]).toMatchObject({ productName: '鉄くず', unitPrice: '45' });   // 自分で読む一覧は ¥30
  });

  it('品目一覧が空（全品目を外した）でも輪詢は止めない —— 品名なしの来場タブが開き札も出る', async () => {
    getAll.mockResolvedValue({ data: [] });
    renderAt('/cash');
    await ticks();
    expect(useSlipTabStore.getState().tabs.filter((t) => t.fieldWork)).toHaveLength(1);
    expect(screen.getByTestId('field-arrival-cards')).toBeTruthy();
  });

  it('自分で読む品目一覧は 60 秒ごとに読み直す（他の頁で変えた単価を後の来場に使う）', async () => {
    renderAt('/cash');
    await ticks();
    const first = getAll.mock.calls.length;
    expect(first).toBe(1);
    getAll.mockResolvedValue({ data: [{ id: 7, name: '鉄くず', dustRate: 5, unitPrice: 50 }] });
    await act(async () => { await vi.advanceTimersByTimeAsync(60000); });
    expect(getAll.mock.calls.length).toBe(first + 1);
  });

  it('登録に失敗したら連携の状態が error になり（開単頁の小札が出る）、store の retry で本当に取り直す', async () => {
    sessionStorage.clear();
    fieldApi.context.mockRejectedValue(new Error('403'));
    renderAt('/cash');
    await ticks();
    expect(useFieldOrderLinkStore.getState().status).toBe('error');
    expect(fieldApi.context).toHaveBeenCalledTimes(1);
    fieldApi.context.mockResolvedValue({ deviceKey: 'pc_key' });
    await act(async () => { useFieldOrderLinkStore.getState().retry(); });
    await ticks();
    expect(fieldApi.context).toHaveBeenCalledTimes(2);
    expect(useFieldOrderLinkStore.getState().status).toBe('ok');
  });
});
