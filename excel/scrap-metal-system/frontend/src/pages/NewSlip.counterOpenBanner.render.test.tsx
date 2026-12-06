// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useFieldOrderLinkStore } from '../stores/useFieldOrderLinkStore';

/**
 * 🔴 開単頁の標籤行に「営業開始／OCR 端末なし」の胶囊が載っていること（A 審 #1291 ①）。
 * 端末なしの黄色は手で閉じられない裁定なので、頁から外れても誰も気づかない形を残さない。
 * 胶囊そのものの中身は CounterOpenBanner.render.test が見る。ここは「頁が置いているか」だけ。
 */
vi.mock('../api/counter', async orig => ({...await orig<typeof import('../api/counter')>(),listCounterSessionsByTab:vi.fn().mockResolvedValue([])}));
vi.mock('../api/products', () => ({ productApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/statistics', () => ({ operatorApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../utils/draftStorage', () => ({ loadDraft: () => null, saveDraft: () => true }));
vi.mock('../components/SlipForm', () => ({ default: () => <div data-testid="slip-form" /> }));
vi.mock('../components/counter/CounterOpenBanner', () => ({ default: () => <div data-testid="counter-open-banner-stub" /> }));
vi.mock('../components/counter/FieldTerminalBanner', () => ({ default: () => null }));
vi.mock('../components/OnboardingTour', () => ({ default: () => null }));
vi.mock('../components/DraftListDialog', () => ({ default: () => null }));
vi.mock('../components/InputHistoryDialog', () => ({ default: () => null }));
vi.mock('../components/DailyLedgerChip', () => ({ default: () => null }));
vi.mock('../components/CashRefillChip', () => ({ default: () => null }));
vi.mock('../components/TabBar', () => ({ default: ({ rowNotice }: { rowNotice?: ReactNode }) => <div data-testid="tab-bar-row-notice">{rowNotice}</div> }));
vi.mock('../stores/useTourStore', () => ({ default: (selector: (value: unknown) => unknown) => selector({ hasSeenTour: true, tourActive: false, startTour: vi.fn() }) }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() } }));
import NewSlip from './NewSlip';

beforeEach(() => {
  vi.clearAllMocks();
  useFieldOrderLinkStore.setState({ status: 'ok' });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  useLayoutStore.setState({ locale: 'ja-JP' });
  useSlipTabStore.getState().closeAllTabs();
  useSlipTabStore.setState({ initialized: true, plateEditorValidity: {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('開単頁の OCR 胶囊（/evolve OCR 受付 v1 B1）', () => {
  it('🔴 標籤行の右（rowNotice）に 1 つだけ置く —— 頁の上の帯へ戻さない', () => {
    render(<NewSlip />);
    const pills = screen.getAllByTestId('counter-open-banner-stub');
    expect(pills).toHaveLength(1);
    expect(screen.getByTestId('tab-bar-row-notice').contains(pills[0])).toBe(true);
  });
});
