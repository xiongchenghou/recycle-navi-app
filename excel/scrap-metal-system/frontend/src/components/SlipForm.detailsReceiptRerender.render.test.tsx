// @vitest-environment jsdom
import { Profiler } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
const receipt = vi.hoisted(() => vi.fn());
vi.mock('../hooks/useCustomerNameWidth', () => ({ useCustomerNameWidth: () => 400 }));
vi.mock('../hooks/useScannerAgentStatus', () => ({ useScannerAgentStatus: () => null }));
vi.mock('../hooks/useIdDocumentStatus', () => ({ useIdDocumentStatus: () => ({ status: null, loading: false, reload: vi.fn() }) }));
vi.mock('../hooks/useSurnameSuggest', () => ({ useSurnameSuggest: () => [] }));
// 「顔で探す」の開関は実の通信で聞く。答えの来る時刻が実時間なので、数えている窓へ落ちると 1 回ぶれる → 止めておく
vi.mock('../hooks/useFaceLookupEnabled', () => ({ useFaceLookupEnabled: () => null }));
vi.mock('../api/notificationSettings', () => ({ notificationSettingsApi: { channelStatus: () => new Promise(() => {}) } }));
vi.mock('./slip/SlipPhotoPanel', () => ({ default: () => null }));
vi.mock('./customer/IdScanLauncher', () => ({ default: () => null }));
vi.mock('./customer/IdScanTray', () => ({ default: () => null }));
vi.mock('./customer/InvoiceRegistrationPicker', () => ({ default: () => null }));
vi.mock('./ProductSelector', () => ({ default: () => null }));
vi.mock('./RemarkDropdown', () => ({ default: () => null }));
vi.mock('./CustomerSearchDropdown', () => ({ default: () => null }));
vi.mock('../api/offSlipCharges', () => ({
  offSlipChargeApi: { gomi: () => new Promise(() => {}), forSlip: () => new Promise(() => {}) },
}));
vi.mock('../api/counter', async importOriginal => ({
  ...await importOriginal<typeof import('../api/counter')>(),
  getCounterDetailsReceipt: receipt,
  listCounterSessionsByTab: vi.fn().mockResolvedValue([]),
}));
// 🔴 上で止めていない読み（秤・外場・写真・伝票本体など）は実の XHR で失敗し、その答えが実時間で届く。
//    混んだ CI 機では数えている窓へ落ちて 1 回ぶれた（run 44724257080）→ 返事の来ない読みにして実時間から切り離す
vi.mock('../api/client', async importOriginal => {
  const actual = await importOriginal<typeof import('../api/client')>();
  const never = () => new Promise(() => {});
  return { ...actual, default: { ...actual.default, get: never, post: never, put: never, patch: never, delete: never, request: never } };
});
import SlipForm from './SlipForm';

/**
 * 性能体検 #2（audit-20261113/10-newslip-perf.md）: 保存済みの伝票は 2.5 秒ごとに客の確認（details-receipt）を読む。
 * 中身が同じでも新しいオブジェクトを set していたので、変化が無くても SlipForm 全体が 2.5 秒ごとに描き直されていた。
 */
const store = () => useSlipTabStore.getState();
let tabId: string;
const sameContent = () => ({ id: 'session-A', slipId: 77, status: 'IN_PROGRESS', detailsConfirmedAt: null,
  details: { rev: 'r1', confirmedRev: null, total: 1000, confirmedTotal: null } });

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  useSlipTabStore.setState({ defaultItemRows: 3 });
  store().closeAllTabs();
  tabId = store().activeTabId;
  store().updateTabFields(tabId, { savedSlipId: 77, savedSlipNo: 77, slipStatus: 'SAVED', isDirty: false });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); receipt.mockReset(); });

async function settle() { await act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); }); }

/** 3 回の読み直しの間に SlipForm が何回 commit したか（他の時計で起きる描き直しも含む） */
async function commitsOverThreeReads(): Promise<number> {
  let commits = 0;
  render(<Profiler id="slip" onRender={() => { commits++; }}>
    <SlipForm tabId={tabId} products={[]} operators={[]} isActive />
  </Profiler>);
  await settle();
  await act(async () => { vi.advanceTimersByTime(2500); }); await settle();
  const before = commits;
  for (let i = 0; i < 3; i++) { await act(async () => { vi.advanceTimersByTime(2500); }); await settle(); }
  return commits - before;
}

describe('客の確認の読み直し（2.5 秒ごと）', () => {
  it('🔴 中身が変わらなければ、読み直しのぶん SlipForm を描き直さない（返事が来ない時と同じ回数）', async () => {
    receipt.mockImplementation(() => new Promise(() => {}));
    const baseline = await commitsOverThreeReads();
    cleanup();
    receipt.mockReset();
    receipt.mockImplementation(async () => sameContent());
    const commits = await commitsOverThreeReads();
    expect(receipt.mock.calls.length, '読み直しは走った（陽性対照）').toBeGreaterThanOrEqual(4);
    expect(commits, '同じ中身の読み直しで増えない').toBe(baseline);
  });

  it('🔴 客が確認した（状態だけ変わり rev は同じ）なら描き直す —— 「確認済み」を取りこぼさない', async () => {
    receipt.mockImplementation(async () => sameContent());
    let commits = 0;
    render(<Profiler id="slip" onRender={() => { commits++; }}>
      <SlipForm tabId={tabId} products={[]} operators={[]} isActive />
    </Profiler>);
    await settle();
    await act(async () => { vi.advanceTimersByTime(2500); }); await settle();
    const before = commits;
    receipt.mockImplementation(async () => ({ ...sameContent(), status: 'COMPLETED', detailsConfirmedAt: '2026-11-18T09:00:00',
      details: { rev: 'r1', confirmedRev: 'r1', total: 1000, confirmedTotal: 1000 } }));
    await act(async () => { vi.advanceTimersByTime(2500); }); await settle();
    expect(commits - before).toBeGreaterThan(0);
  });
});
