// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';

const layout = vi.hoisted(() => ({ mobile: false }));
vi.mock('../hooks/useIsMobile', () => ({ useIsMobile: () => layout.mobile }));
vi.mock('../hooks/useCustomerNameWidth', () => ({ useCustomerNameWidth: () => 400 }));
vi.mock('../hooks/useScannerAgentStatus', () => ({ useScannerAgentStatus: () => null }));
vi.mock('../hooks/useIdDocumentStatus', () => ({ useIdDocumentStatus: () => ({ status: null, loading: false, reload: vi.fn() }) }));
vi.mock('../hooks/useSurnameSuggest', () => ({ useSurnameSuggest: () => [] }));
vi.mock('../api/notificationSettings', () => ({ notificationSettingsApi: { channelStatus: () => new Promise(() => {}) } }));
vi.mock('../api/invoices', () => ({ invoiceApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/billingRules', () => ({ billingRuleApi: { getByCustomer: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('./slip/SlipPhotoPanel', () => ({ default: () => null }));
vi.mock('./customer/IdScanLauncher', () => ({ default: () => null }));
vi.mock('./customer/IdScanTray', () => ({ default: () => null }));
vi.mock('./customer/InvoiceRegistrationPicker', () => ({ default: () => null }));
vi.mock('./ProductSelector', () => ({ default: () => null }));
vi.mock('./RemarkDropdown', () => ({ default: () => null }));
vi.mock('./CustomerSearchDropdown', () => ({ default: () => null }));
import SlipForm from './SlipForm';

const store = () => useSlipTabStore.getState();
let tabId: string;

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1920 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  store().closeAllTabs();
  tabId = store().activeTabId;
  layout.mobile = false;
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/**
 * 🔴 第 10 版の交易条（大王 2026-10-05 採用）。守るのは<b>置き場</b>: PC では取引区分・支払方法・現在の向きが
 * 客のカードの上の 1 本に居て、1.4 の整単税別钮の空槽がその右に在る。手機は従来どおりカードの中。
 * 中身の挙動（切替・支払方法・印刷後の無効化）は SlipForm.agentPrint.render.test が持つ。
 */
describe('第 10 版: PC の交易条', () => {
  it('PC: 交易条が客のカードの前に在り、取引区分・支払方法・整単税別の槽・道具の置き場を 1 本に持つ', async () => {
    const { container } = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await act(async () => {});
    const strip = screen.getByTestId('entry-trade-strip');
    const customer = container.querySelector('.entry-form__customer')!;
    expect(customer).toBeTruthy();
    // 交易条はカードの<b>前</b>（DOM 順＝画面の上）
    expect(strip.compareDocumentPosition(customer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(strip).getByRole('group', { name: '取引区分' })).toBeTruthy();
    expect(within(strip).getByTestId('entry-payment-choice')).toBeTruthy();
    // 「現在：…伝票 向…」は PC では出さない（大王 2026-10-24 屏 A）。整単税別の槽は買取でも在る（右の道具が動かない）
    expect(screen.queryByTestId('entry-type-context')).toBeNull();
    expect(strip.querySelector('[data-slot="whole-tax"]')).toBeTruthy();
    // 道具の胶囊の置き場は交易条の最後（右端）
    expect(strip.lastElementChild?.getAttribute('data-slot')).toBe('order-tools');
    expect(strip.closest('.entry-form__trade-host')).toBeTruthy();
    expect(strip.getAttribute('data-slip-type')).toBe('PURCHASE');
    // カードの中には取引区分が残っていない（二重に出さない）
    expect(customer.querySelector('.entry-form__financial-choice')).toBeNull();
    expect(container.querySelectorAll('.entry-type-switch')).toHaveLength(1);
    act(() => store().updateTabFields(tabId, { slipType: 'SALE' }));
    expect(strip.getAttribute('data-slip-type')).toBe('SALE');
  });

  it('未ロックの交易条は押せる（pointer-events:none は印刷後などロック時だけ。A の変異「常に none」を捕まえる）', async () => {
    const { container } = render(<><style>{'.pointer-events-none { pointer-events: none; }'}</style><SlipForm tabId={tabId} products={[]} operators={[]} isActive /></>);
    await act(async () => {});
    const strip = screen.getByTestId('entry-trade-strip');
    expect(getComputedStyle(strip).pointerEvents).not.toBe('none');
    // 陽性対照: 同じ注入スタイルでロック時の条は none になる（検出器が空振りしていない）
    act(() => store().updateTabFields(tabId, { savedSlipId: 77, savedSlipNo: 77, slipStatus: 'PRINTED', isDirty: false }));
    expect(getComputedStyle(container.querySelector('[data-testid="entry-trade-strip"]')!).pointerEvents).toBe('none');
  });

  it('手機: 交易条は出さず、取引区分は従来どおり客のカードの中（右上の絶対配置と 174px の予算を動かさない）', async () => {
    layout.mobile = true;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    const { container } = render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    await act(async () => {});
    expect(screen.queryByTestId('entry-trade-strip')).toBeNull();
    expect(container.querySelector('.entry-form__customer .entry-form__financial-choice .entry-type-switch')).toBeTruthy();
    expect(screen.getByTestId('entry-type-context')).toBeTruthy();
    expect(container.querySelectorAll('.entry-type-switch')).toHaveLength(1);
  });
});
