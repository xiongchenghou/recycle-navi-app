// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useFieldOrderLinkStore } from '../stores/useFieldOrderLinkStore';

const retry = vi.hoisted(() => vi.fn());
vi.mock('../api/counter', async orig => ({...await orig<typeof import('../api/counter')>(),listCounterSessionsByTab:vi.fn().mockResolvedValue([])}));
vi.mock('../api/products', () => ({ productApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/statistics', () => ({ operatorApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../utils/draftStorage', () => ({ loadDraft: () => null, saveDraft: () => true }));
vi.mock('../components/SlipForm', () => ({ default: () => <div data-testid="slip-form" /> }));
// 頁の上の帯（営業開始・OCR 端末なし）は Router の中でしか描けない。帯そのものは CounterOpenBanner.render.test が見る
vi.mock('../components/counter/CounterOpenBanner', () => ({ default: () => null }));
// 同期切れの小札は外場の格（FieldTerminalBanner）の中へ移った（大王 11-03 問答卡 A）。小札の字・再試行は FieldTerminalBanner.render.test が見る
vi.mock('../components/counter/FieldTerminalBanner', () => ({ default: () => <span data-testid="field-slot" /> }));
vi.mock('../components/OnboardingTour', () => ({ default: () => null }));
vi.mock('../components/DraftListDialog', () => ({ default: () => null }));
vi.mock('../components/InputHistoryDialog', () => ({ default: () => null }));
vi.mock('../components/DailyLedgerChip', () => ({ default: () => null }));
vi.mock('../components/CashRefillChip', () => ({ default: () => null }));
vi.mock('../components/TabBar', () => ({ default: ({ ledgerChip, rowNotice }: { ledgerChip?: ReactNode; rowNotice?: ReactNode }) => <div data-testid="tab-bar">{ledgerChip}{rowNotice}</div> }));
vi.mock('../stores/useTourStore', () => ({ default: (selector: (value: unknown) => unknown) => selector({ hasSeenTour: true, tourActive: false, startTour: vi.fn() }) }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
import NewSlip from './NewSlip';
import { productApi } from '../api/products';

beforeEach(() => {
  vi.clearAllMocks();
  useFieldOrderLinkStore.setState({ status: 'error', retry });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  useLayoutStore.setState({ locale: 'ja-JP' });
  useSlipTabStore.getState().closeAllTabs();
  useSlipTabStore.setState({ initialized: true, plateEditorValidity: {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('外場同期が切れたときの小札（D 対照 10-14）', () => {
  it('🔴 タブ列の外場の格の中に出る —— 右下に浮かせて「印刷 · 出納帳へ記入」に被せない・格の横に別の胶囊を足さない', () => {
    render(<NewSlip />);
    expect(screen.getByTestId('tab-bar').contains(screen.getByTestId('field-slot'))).toBe(true);
    expect(screen.queryByText('外場同期：未接続（クリックで再試行）'), '頁が自分で別の胶囊を出さない（標籤が縮む）').toBeNull();
  });

  it('手元の品目一覧を外場連携（Layout）へ渡す —— この頁で変えた単価で外場のタブが開く', async () => {
    useFieldOrderLinkStore.setState({ products: null });
    const list = [{ id: 7, name: '鉄くず', dustRate: 5, unitPrice: 45 }];
    vi.mocked(productApi.getAll).mockResolvedValueOnce({ data: list } as never);
    const { unmount } = render(<NewSlip />);
    await waitFor(() => expect(useFieldOrderLinkStore.getState().products).toEqual(list));
    unmount();
    expect(useFieldOrderLinkStore.getState().products).toBeNull();   // 閉じたら Layout が自分で読み直す
  });
});
