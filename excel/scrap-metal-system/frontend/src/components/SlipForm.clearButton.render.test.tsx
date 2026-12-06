// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { requestClearTab } from '../utils/clearTabSignal';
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
const store = () => useSlipTabStore.getState();
let tabId: string;
const rows = () => store().getTab(tabId)!.items.length;
beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  useLayoutStore.setState({ locale: 'zh-CN' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: null });
  useSlipTabStore.setState({ defaultItemRows: 3 });
  store().closeAllTabs();
  tabId = store().activeTabId;
});
afterEach(() => { cleanup(); vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function mount() {
  store().updateTabItem(tabId, 0, { productName: '合成鉄', grossWeight: '100' });
  store().updateTabFields(tabId, { customerName: '合成商事' });
  return render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
}
const filled = () => !!store().getTab(tabId)!.items[0].productName;

describe('「クリア」ボタン（Q-28・位置は 2026-11-24 に交易条の右端へ・手機は車号の真上のまま）', () => {
  it('🔴 押した瞬間に空になる（確認ダイアログなし）。右下の旧ボタンは無い', () => {
    const { container, queryByRole } = mount();
    const btn = container.querySelector<HTMLButtonElement>('[data-testid="clear-slip-button"]')!;
    expect(btn).toBeTruthy();
    expect(btn.getAttribute('title')).toContain('Ctrl+Shift+Backspace');
    expect(container.querySelector('.entry-form__clear')).toBeNull();
    expect(filled()).toBe(true);
    fireEvent.click(btn);
    expect(queryByRole('dialog')).toBeNull();
    expect(filled()).toBe(false);
  });
  it('🔴 PC は交易条の右端（伝票番号・☰ の左）に普通の大きさの釦。車号の真上・客名の隣には居ない（大王 2026-11-24 問答卡 甲）', () => {
    const { container } = mount();
    // 1 か所だけ（車号の上に古い扁い釦を残すと querySelector は先頭だけ拾い、下の検査が残りを見落とす・A2 11-24 指摘）
    expect(container.querySelectorAll('[data-testid="clear-slip-button"]')).toHaveLength(1);
    expect(container.querySelector('.entry-form__plate-head [data-testid="clear-slip-button"]')).toBeNull();
    const btn = container.querySelector('[data-testid="clear-slip-button"]')!;
    const strip = container.querySelector('[data-testid="entry-trade-strip"]')!;
    const slot = container.querySelector('.entry-form__trade-clear')!;
    expect(slot.contains(btn)).toBe(true);
    expect(strip.contains(slot)).toBe(true);
    // 右寄せの組の先頭: ☰ の置き場より前
    expect(slot.compareDocumentPosition(strip.querySelector('[data-slot="order-tools"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelector('.entry-form__plate')!.contains(btn)).toBe(false);
    expect(container.querySelector('.entry-form__name')!.contains(btn)).toBe(false);
    // 扁い 24px（h-6）・列幅いっぱいではなく、36px の普通の釦・字は「清空本单」
    expect(btn.className).toContain('h-9');
    expect(btn.className).not.toContain('h-6');
    expect(btn.className).not.toContain('w-full');
    expect(btn.textContent).toBe('清空本单');
    // 車号の見出しは見える（車牌詳細の見出しと並ぶ）
    const label = container.querySelector('.entry-form__plate-head label')!;
    expect(label.className).not.toContain('sr-only');
    expect(label.textContent).toContain('车号');
  });
  it('手機は今までどおり車号の見出しの行（交易条は PC だけ）', () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('max-width: 767px'), addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    const { container } = mount();
    expect(container.querySelectorAll('[data-testid="clear-slip-button"]')).toHaveLength(1);
    const btn = container.querySelector('[data-testid="clear-slip-button"]')!;
    expect(container.querySelector('.entry-form__plate-head')!.contains(btn)).toBe(true);
    expect(container.querySelector('[data-testid="entry-trade-strip"]')).toBeNull();
    expect(btn.className).toContain('w-full');
    expect(container.querySelector('.entry-form__plate-head label')!.className).toContain('sr-only');
  });
  it('🔴 Tab の順に入らない（交易条から車号へ Tab で行く途中で Enter/空白で誤って整単を消さない）。キーボードは Ctrl+Shift+Backspace が残る', () => {
    const { container } = mount();
    const btn = container.querySelector<HTMLButtonElement>('[data-testid="clear-slip-button"]')!;
    expect(btn.tabIndex).toBe(-1);
  });
  it('🔴 Ctrl+Shift+Backspace でも消える。⌘+Shift+Backspace では消えない', () => {
    mount();
    fireEvent.keyDown(window, { key: 'Backspace', ctrlKey: false, metaKey: true, shiftKey: true });
    expect(filled()).toBe(true);
    fireEvent.keyDown(window, { key: 'Backspace', ctrlKey: true, shiftKey: true });
    expect(filled()).toBe(false);
  });
  it('🔴 タブの右クリックからの合図でも消える（別のタブの合図では消えない）', () => {
    mount();
    act(() => requestClearTab('someone-else'));
    expect(filled()).toBe(true);
    act(() => requestClearTab(tabId));
    expect(filled()).toBe(false);
  });

  it('🔴 全タブの SlipForm は常駐する: 非活動の SlipForm はショートカットで消えない（活動中の 1 枚だけ消える）', () => {
    store().updateTabItem(tabId, 0, { productName: '合成鉄', grossWeight: '100' });
    act(() => { store().addTab(); });
    const other = store().activeTabId;
    store().updateTabItem(other, 0, { productName: '合成銅', grossWeight: '5' });
    render(<><SlipForm tabId={tabId} products={[]} operators={[]} isActive={false} /><SlipForm tabId={other} products={[]} operators={[]} isActive /></>);
    fireEvent.keyDown(window, { key: 'Backspace', ctrlKey: true, shiftKey: true });
    expect(store().getTab(other)!.items[0].productName).toBe('');
    expect(store().getTab(tabId)!.items[0].productName).toBe('合成鉄');
  });

  it('🔴 ロック中（印刷済み等）のタブはショートカット・右クリックの合図でも消えない', () => {
    store().updateTabItem(tabId, 0, { productName: '合成鉄', grossWeight: '100' });
    store().updateTabFields(tabId, { slipStatus: 'LEDGER_CONFIRMED' });
    render(<SlipForm tabId={tabId} products={[]} operators={[]} isActive />);
    fireEvent.keyDown(window, { key: 'Backspace', ctrlKey: true, shiftKey: true });
    act(() => requestClearTab(tabId));
    expect(store().getTab(tabId)!.items[0].productName).toBe('合成鉄');
  });
});
