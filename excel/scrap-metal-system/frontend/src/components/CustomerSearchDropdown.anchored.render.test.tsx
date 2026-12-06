// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRef, useRef, useState, type ComponentProps } from 'react';
import CustomerSearchDropdown, { type CustomerSearchDropdownHandle } from './CustomerSearchDropdown';
import { customerApi } from '../api/customers';
import { useLayoutStore } from '../stores/useLayoutStore';
import { translate } from '../i18n';
import type { Customer } from '../types';
import Modal from './ui/Modal';

vi.mock('../api/customers', () => ({ customerApi: {
  update: vi.fn().mockResolvedValue({ data: {} }), updatePhoto: vi.fn().mockResolvedValue({ data: {} }),
  delete: vi.fn().mockResolvedValue({ data: {} }),
  batchAction: vi.fn().mockResolvedValue({ data: { action: 'DELETE', dryRun: true, results: [{ id: 17, outcome: 'WOULD_DO' }], counts: { WOULD_DO: 1 } } }),
} }));

const customer: Customer = {
  id: 17, name: '佐藤', plateNo: '1234', region: '', plateRegion: '相模',
  plateClass: '430', plateKana: 'あ', features: '白いトラック',
} as Customer;
let anchorRect: DOMRect;
let clipRect: DOMRect;
let reduced = false;
function rect(left: number, top: number, width: number, height: number): DOMRect {
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) };
}
function Fixture({ apiRef, ...extra }: Partial<ComponentProps<typeof CustomerSearchDropdown>> & {
  apiRef?: React.Ref<CustomerSearchDropdownHandle>;
}) {
  const anchor = useRef<HTMLInputElement>(null);
  return <section data-testid="clip" style={{ overflowX: 'hidden', overflowY: 'hidden' }}>
    <input data-testid="anchor" ref={anchor} />
    <CustomerSearchDropdown anchorRef={anchor} ref={apiRef} results={[customer]} visible loading={false}
      onSelect={vi.fn()} {...extra} />
  </section>;
}
function layer(): HTMLDivElement {
  const panel = document.body.querySelector<HTMLDivElement>('[data-customer-dropdown-layer="anchored"]');
  expect(panel).toBeTruthy();
  return panel!;
}

function DismissFixture({ onClose, ...extra }: ComponentProps<typeof Fixture>) {
  const [visible, setVisible] = useState(true);
  return <><h2>品目明細</h2><Fixture {...extra} visible={visible} onClose={() => {
    setVisible(false);
    onClose?.();
  }} /></>;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  vi.mocked(customerApi.update).mockResolvedValue({ data: {} } as never);
  reduced = false;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
  anchorRect = rect(820, 120, 400, 40);
  clipRect = rect(0, 100, 1280, 80);
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  // Verify compatibility with existing persisted popup dimensions.
  localStorage.setItem('customer-dropdown-size', JSON.stringify({ w: 720, h: 360 }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('prefers-reduced-motion') ? reduced : window.innerWidth < 768,
    media: query, addEventListener() {}, removeEventListener() {},
  }));
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.dataset.testid === 'anchor') return anchorRect;
    if (this.dataset.testid === 'clip') return clipRect;
    if (this.dataset.customerDropdownLayer) return rect(
      parseFloat(this.style.left) || 0, parseFloat(this.style.top) || 0,
      parseFloat(this.style.width) || 720, Math.min(800, parseFloat(this.style.maxHeight) || 360),
    );
    if (this.classList.contains('customer-dropdown-scroll')) return rect(552, 164, 720, 180);
    return rect(0, 0, 0, 0);
  });
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('customer-dropdown-scroll') || this.dataset.customerDropdownLayer ? 800 : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('customer-dropdown-scroll') ? 180 : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(900);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(240);
  HTMLElement.prototype.scrollIntoView = vi.fn();
  HTMLElement.prototype.scrollTo = vi.fn();
  useLayoutStore.setState({ locale: 'ja-JP' });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('customer candidates use the visible viewport without disturbing entry behaviour', () => {
  it('places a successful empty result in the anchored layer and requires an explicit registration action', () => {
    const apiRef = createRef<CustomerSearchDropdownHandle>();
    const onNewCustomer = vi.fn();
    render(<Fixture apiRef={apiRef} results={[]} empty onNewCustomer={onNewCustomer} searchLabel="車号 · 88" />);
    expect(layer().contains(screen.getByText('一致する顧客はありません'))).toBe(true);
    const action = screen.getByRole('button', { name: /新規顧客を登録/ });
    act(() => apiRef.current?.selectHighlighted());
    expect(onNewCustomer).not.toHaveBeenCalled();
    act(() => apiRef.current?.navigateDown());
    expect(document.activeElement).toBe(action);
    fireEvent.click(action);
    expect(onNewCustomer).toHaveBeenCalledOnce();
  });

  it('offers retry, never registration, when lookup failed', () => {
    const apiRef = createRef<CustomerSearchDropdownHandle>();
    const onNewCustomer = vi.fn(); const onRetry = vi.fn();
    render(<Fixture apiRef={apiRef} results={[]} error onNewCustomer={onNewCustomer} onRetry={onRetry} />);
    expect(layer().contains(screen.getByText('顧客を検索できませんでした'))).toBe(true);
    expect(screen.queryByRole('button', { name: /新規顧客を登録/ })).toBeNull();
    act(() => apiRef.current?.triggerNewCustomer());
    expect(onNewCustomer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /再検索/ }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('keeps empty and failed panels out of hidden orders', () => {
    render(<Fixture results={[]} empty error enabled={false} onRetry={vi.fn()} onNewCustomer={vi.fn()} />);
    expect(document.querySelector('[data-customer-dropdown-layer="anchored"]')).toBeNull();
  });

  it('closes the candidates on Escape from the anchor even when the parent only resets the highlight', () => {
    const apiRef = createRef<CustomerSearchDropdownHandle>();
    const onClose = vi.fn();
    render(<DismissFixture apiRef={apiRef} onClose={onClose} />);
    const anchor = screen.getByTestId('anchor');
    anchor.addEventListener('keydown', () => apiRef.current?.resetHighlight());
    anchor.focus();
    fireEvent.keyDown(anchor, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
    expect(document.body.querySelector('[data-customer-dropdown-layer]')).toBeNull();
    expect(document.activeElement).toBe(anchor);
  });

  it.each([false, true])('requests dismissal on an outside static heading, including loading=%s', (loading) => {
    const onClose = vi.fn();
    render(<DismissFixture loading={loading} onClose={onClose} />);
    fireEvent.mouseDown(screen.getByTestId('anchor'));
    fireEvent.mouseDown(layer());
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.mouseDown(screen.getByRole('heading', { name: '品目明細' }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('does not dismiss or save when Escape cancels an IME composition', () => {
    const onClose = vi.fn();
    render(<Fixture onClose={onClose} />);
    fireEvent.mouseDown(screen.getByTitle(translate('ja-JP', 'ui.customerSearch.editFeaturesTitle')));
    const field = screen.getByPlaceholderText(translate('ja-JP', 'ui.customerSearch.edit.featuresPlaceholder'));
    fireEvent.keyDown(field, { key: 'Escape', isComposing: true });
    fireEvent.keyDown(field, { key: 'Escape', keyCode: 229 });
    expect(screen.getByDisplayValue('白いトラック')).toBeTruthy();
    expect(customerApi.update).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each(['outside', 'Escape'])('waits for the latest draft to save before %s dismisses the editor and candidates', async (action) => {
    const finish: (() => void)[] = [];
    vi.mocked(customerApi.update).mockImplementation(() => new Promise((resolve) => {
      finish.push(() => resolve({ data: {} } as never));
    }));
    const onClose = vi.fn();
    render(<DismissFixture onClose={onClose} />);
    fireEvent.mouseDown(screen.getByTitle(translate('ja-JP', 'ui.customerSearch.editFeaturesTitle')));
    const field = screen.getByPlaceholderText(translate('ja-JP', 'ui.customerSearch.edit.featuresPlaceholder'));
    fireEvent.change(field, { target: { value: '青いトラック・右側に傷' } });
    if (action === 'Escape') fireEvent.keyDown(field, { key: 'Escape' });
    else fireEvent.mouseDown(screen.getByRole('heading', { name: '品目明細' }));
    // 保存は**順に**送る（同時だと後端の updateById が行ごと上書きし、直した車号が戻る。
    // 2026-09-16 に実ブラウザ + 実 DB で実測）。なので 1 本目だけが出ている状態から始まる
    expect(customerApi.update).toHaveBeenCalledWith(17, { features: '青いトラック・右側に傷' });
    expect(customerApi.update).toHaveBeenCalledTimes(1);
    expect(screen.getByDisplayValue('青いトラック・右側に傷')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    // 1 本終わるごとに次が出る。特徴と車牌詳細の 2 本が終わるまで閉じない
    while (finish.length > 0) {
      await act(async () => { finish.shift()!(); });
    }
    expect(customerApi.update).toHaveBeenCalledTimes(2);
    expect(onClose).toHaveBeenCalledOnce();
    expect(document.body.querySelector('[data-customer-dropdown-layer]')).toBeNull();
    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(customerApi.update).toHaveBeenCalledTimes(2);
  });

  it('retains the editable draft when a dismissal save fails', async () => {
    vi.mocked(customerApi.update).mockRejectedValue(new Error('offline'));
    const onClose = vi.fn();
    render(<Fixture onClose={onClose} />);
    fireEvent.mouseDown(screen.getByTitle(translate('ja-JP', 'ui.customerSearch.editFeaturesTitle')));
    const field = screen.getByPlaceholderText(translate('ja-JP', 'ui.customerSearch.edit.featuresPlaceholder'));
    fireEvent.change(field, { target: { value: 'まだ保存できない特徴' } });
    await act(async () => { fireEvent.keyDown(field, { key: 'Escape' }); });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue('まだ保存できない特徴')).toBeTruthy();
  });

  it('keeps newer typing if an earlier dismissal save finishes afterwards', async () => {
    const finish: (() => void)[] = [];
    vi.mocked(customerApi.update).mockImplementation(() => new Promise((resolve) => {
      finish.push(() => resolve({ data: {} } as never));
    }));
    const onClose = vi.fn();
    render(<Fixture onClose={onClose} />);
    fireEvent.mouseDown(screen.getByTitle(translate('ja-JP', 'ui.customerSearch.editFeaturesTitle')));
    const field = screen.getByPlaceholderText(translate('ja-JP', 'ui.customerSearch.edit.featuresPlaceholder'));
    fireEvent.change(field, { target: { value: '一度目' } });
    fireEvent.keyDown(field, { key: 'Escape' });
    fireEvent.change(field, { target: { value: '続けて記入した特徴' } });
    await act(async () => { finish.forEach((resolve) => resolve()); });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue('続けて記入した特徴')).toBeTruthy();
  });

  it('closes after a filter previously held the parent blur and focus moves to the body', () => {
    const onClose = vi.fn();
    const onEditingChange = vi.fn();
    render(<DismissFixture onClose={onClose} onEditingChange={onEditingChange}
      results={Array.from({ length: 6 }, (_, i) => ({ ...customer, id: i + 1 }))} />);
    const filter = screen.getByPlaceholderText(translate('ja-JP', 'ui.customerSearch.filterPlaceholder'));
    act(() => { filter.focus(); });
    expect(onEditingChange).toHaveBeenLastCalledWith(true);
    fireEvent.mouseDown(screen.getByRole('heading', { name: '品目明細' }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(onEditingChange).toHaveBeenLastCalledWith(false);
    expect(document.activeElement).toBe(document.body);
    expect(document.body.querySelector('[data-customer-dropdown-layer]')).toBeNull();
  });

  it('shows what goes with the customer in the reserved slot and never blocks the delete (大王 2026-11-02)', async () => {
    vi.mocked(customerApi.batchAction).mockResolvedValueOnce({ data: { action: 'DELETE', dryRun: true, counts: { WOULD_DO: 1 },
      results: [{ id: 17, outcome: 'WOULD_DO', warnings: ['ID_RETENTION', 'INVOICES'] }] } } as never);
    render(<Fixture />);
    fireEvent.mouseDown(screen.getByTitle(translate('ja-JP', 'ui.customerSearch.deleteCustomerTitle')));
    const slot = screen.getByTestId('customer-delete-notice-slot');
    expect(slot.hasAttribute('data-reserved-slot')).toBe(true);
    expect(slot.textContent).toBe(translate('ja-JP', 'ui.customerSearch.deleteChecking'));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    const warnings = screen.getByTestId('customer-delete-warnings');
    expect(customerApi.batchAction).toHaveBeenCalledWith('DELETE', [17], true);
    expect(warnings.textContent).toContain(translate('ja-JP', 'customerBatch.warn.ID_RETENTION'));
    expect(warnings.textContent).toContain(translate('ja-JP', 'customerBatch.warn.INVOICES'));
    const yes = screen.getByText(translate('ja-JP', 'ui.customerSearch.deleteConfirmYes')).closest('button')!;
    expect(yes.disabled).toBe(false);
    await act(async () => { fireEvent.click(yes); });
    expect(customerApi.delete).toHaveBeenCalledWith(17);
  });

  it('still lets the delete go through when the preview cannot be fetched', async () => {
    vi.mocked(customerApi.batchAction).mockRejectedValueOnce(new Error('offline'));
    render(<Fixture />);
    fireEvent.mouseDown(screen.getByTitle(translate('ja-JP', 'ui.customerSearch.deleteCustomerTitle')));
    const slot = screen.getByTestId('customer-delete-notice-slot');
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(slot.textContent).toBe('');
    const yes = screen.getByText(translate('ja-JP', 'ui.customerSearch.deleteConfirmYes')).closest('button')!;
    expect(yes.disabled).toBe(false);
    await act(async () => { fireEvent.click(yes); });
    expect(customerApi.delete).toHaveBeenCalledWith(17);
  });

  it('uses the first Escape to cancel inline deletion without deleting or dismissing the candidates', () => {
    const onClose = vi.fn();
    render(<Fixture onClose={onClose} />);
    fireEvent.mouseDown(screen.getByTitle(translate('ja-JP', 'ui.customerSearch.deleteCustomerTitle')));
    expect(screen.getByText(translate('ja-JP', 'ui.customerSearch.deleteConfirmYes'))).toBeTruthy();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByText(translate('ja-JP', 'ui.customerSearch.deleteConfirmYes'))).toBeNull();
    expect(customerApi.delete).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(layer()).toBeTruthy();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it.each(['data-mini-region-picker', 'data-kana-picker', 'data-class-numpad', 'dialog', 'alertdialog'])
    ('lets the nested %s receive outside clicks and Escape without closing or saving the customer editor', (kind) => {
      const onClose = vi.fn();
      render(<Fixture onClose={onClose} />);
      fireEvent.mouseDown(screen.getByTitle(translate('ja-JP', 'ui.customerSearch.editFeaturesTitle')));
      const portal = document.createElement('div');
      if (kind.startsWith('data-')) portal.setAttribute(kind, '');
      // 本物の ClassNumPad の弹層は data-class-numpad と role=dialog の両方を持つ（開く釦は data-class-numpad だけ・2026-10-13）
      if (kind === 'data-class-numpad') portal.setAttribute('role', 'dialog');
      else if (kind === 'dialog' || kind === 'alertdialog') portal.setAttribute('role', kind);
      document.body.appendChild(portal);
      try {
        act(() => vi.advanceTimersByTime(1));
        fireEvent.mouseDown(portal);
        fireEvent.keyDown(portal, { key: 'Escape' });
        expect(screen.getByDisplayValue('白いトラック')).toBeTruthy();
        expect(customerApi.update).not.toHaveBeenCalled();
        expect(onClose).not.toHaveBeenCalled();
      } finally { portal.remove(); }
    });

  it('closes the candidates on an outside click while only a ClassNumPad open button (no dialog) is on the page', () => {
    const onClose = vi.fn();
    render(<DismissFixture onClose={onClose} />);
    // 「車牌で絞る」の分類番号の開く釦は data-class-numpad だけを持つ。層が開いていない限り外を押せば閉じる（2026-10-13）
    const button = document.createElement('button');
    button.setAttribute('data-class-numpad', '');
    document.body.appendChild(button);
    try {
      fireEvent.mouseDown(screen.getByRole('heading', { name: '品目明細' }));
      expect(onClose).toHaveBeenCalledOnce();
    } finally { button.remove(); }
  });

  it('escapes the short clipped customer card and clamps a right-side input inside the viewport', () => {
    render(<Fixture />);
    expect(layer().parentElement).toBe(document.body);
    expect(screen.getByTestId('clip').contains(layer())).toBe(false);
    expect(layer().style.position).toBe('fixed');
    expect(layer().style.left).toBe('552px');
    expect(layer().style.width).toBe('720px');
    expect(layer().style.top).toBe('164px');
    expect(layer().style.maxHeight).toBe('360px');
    expect(layer().style.visibility).toBe('visible');
  });

  it('fits the loading layer above a low anchor and preserves the saved wanted size', () => {
    const saved = JSON.stringify({ w: 1800, h: 900 });
    localStorage.setItem('customer-dropdown-size', saved);
    anchorRect = rect(900, 730, 320, 40);
    clipRect = rect(0, 0, 1280, 800);
    render(<Fixture results={[]} visible={false} loading />);
    expect(screen.getByText(translate('ja-JP', 'ui.customerSearch.searching'))).toBeTruthy();
    expect(layer().dataset.placement).toBe('top');
    expect(layer().style.left).toBe('872px');
    expect(layer().style.width).toBe('400px');
    expect(layer().style.top).toBe('8px');
    expect(layer().style.maxHeight).toBe('718px');
    expect(localStorage.getItem('customer-dropdown-size')).toBe(saved);
  });

  it('responds to viewport resizing without overwriting the desktop width preference', () => {
    localStorage.setItem('customer-dropdown-size', JSON.stringify({ w: 900, h: 400 }));
    render(<Fixture />);
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    anchorRect = rect(16, 120, 358, 40);
    clipRect = rect(0, 100, 390, 80);
    fireEvent(window, new Event('resize'));
    expect(layer().style.width).toBe('374px');
    expect(layer().style.left).toBe('8px');
    expect(JSON.parse(localStorage.getItem('customer-dropdown-size')!).w).toBe(900);
  });

  it('hides and requests closure when the input scrolls out of its clipped ancestor', () => {
    const onClose = vi.fn();
    render(<Fixture onClose={onClose} />);
    anchorRect = rect(820, 25, 400, 40);
    fireEvent.scroll(screen.getByTestId('clip'));
    expect(layer().style.visibility).toBe('hidden');
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('keeps single-press row selection and imperative keyboard selection wired through the portal', () => {
    const onSelect = vi.fn();
    const apiRef = createRef<CustomerSearchDropdownHandle>();
    render(<Fixture onSelect={onSelect} apiRef={apiRef} />);
    const anchor = screen.getByTestId('anchor');
    anchor.focus();
    fireEvent.mouseDown(screen.getByText('佐藤').closest('.cursor-pointer')!);
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(customer);
    expect(document.activeElement).toBe(anchor);
    act(() => apiRef.current!.navigateDown());
    act(() => apiRef.current!.selectHighlighted());
    expect(onSelect).toHaveBeenCalledTimes(2);
    expect(onSelect).toHaveBeenLastCalledWith(customer);
  });

  it('retains inline editing, protects child pickers and respects reduced motion while revealing edits', async () => {
    reduced = true;
    const onEditingChange = vi.fn();
    render(<Fixture onEditingChange={onEditingChange} />);
    fireEvent.mouseDown(screen.getByTitle(translate('ja-JP', 'ui.customerSearch.editFeaturesTitle')));
    expect(onEditingChange).toHaveBeenLastCalledWith(true);
    const field = screen.getByPlaceholderText(translate('ja-JP', 'ui.customerSearch.edit.featuresPlaceholder'));
    fireEvent.change(field, { target: { value: '青いトラック' } });
    act(() => vi.advanceTimersByTime(100));
    expect(HTMLElement.prototype.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ behavior: 'auto' }));
    const picker = document.createElement('div');
    picker.dataset.kanaPicker = '';
    document.body.appendChild(picker);
    fireEvent.mouseDown(picker);
    expect(screen.getByDisplayValue('青いトラック')).toBeTruthy();
    picker.remove();
    await act(async () => { vi.advanceTimersByTime(800); });
    expect(customerApi.update).toHaveBeenCalledWith(17, { features: '青いトラック' });
  });

  it('keeps resize handles working and persists the changed dimensions on mouse-up', () => {
    render(<Fixture />);
    const grip = layer().querySelector('[class*="cursor-nwse-resize"]');
    expect(grip).toBeTruthy();
    fireEvent.mouseDown(grip!, { clientX: 1000, clientY: 500 });
    fireEvent.mouseMove(document, { clientX: 1050, clientY: 520 });
    fireEvent.mouseUp(document);
    expect(JSON.parse(localStorage.getItem('customer-dropdown-size')!)).toEqual({ w: 770, h: 380 });
  });

  it.each(['n', 'ne'])('moves the %s resize grip with the pointer when the list opens upwards', (edge) => {
    anchorRect = rect(820, 600, 400, 40);
    clipRect = rect(0, 0, 1280, 800);
    render(<Fixture />);
    expect(layer().dataset.placement).toBe('top');
    const originalTop = parseFloat(layer().style.top);
    const originalBottom = originalTop + parseFloat(layer().style.maxHeight);
    const grip = layer().querySelector(`[data-resize-edge="${edge}"]`)!;
    expect(grip.classList.contains('top-0')).toBe(true);
    fireEvent.mouseDown(grip, { clientX: 1000, clientY: originalTop });
    fireEvent.mouseMove(document, { clientX: 1020, clientY: originalTop - 60 });
    expect(layer().dataset.placement).toBe('top');
    expect(parseFloat(layer().style.top)).toBe(originalTop - 60);
    expect(parseFloat(layer().style.top) + parseFloat(layer().style.maxHeight)).toBe(originalBottom);
    fireEvent.mouseUp(document);
    expect(JSON.parse(localStorage.getItem('customer-dropdown-size')!)).toEqual({
      w: edge === 'ne' ? 740 : 720, h: 420,
    });
  });

  it('does not flip to the opposite side while an upward resize crosses the automatic-placement threshold', () => {
    anchorRect = rect(820, 410, 400, 40);
    clipRect = rect(0, 0, 1280, 800);
    render(<Fixture />);
    expect(layer().dataset.placement).toBe('top');
    const originalTop = parseFloat(layer().style.top);
    fireEvent.mouseDown(layer().querySelector('[data-resize-edge="n"]')!, { clientX: 1000, clientY: originalTop });
    fireEvent.mouseMove(document, { clientX: 1000, clientY: originalTop + 50 });
    expect(layer().dataset.placement).toBe('top');
    expect(parseFloat(layer().style.top)).toBe(originalTop + 50);
    expect(layer().style.maxHeight).toBe('310px');
    fireEvent.mouseUp(document);
    expect(JSON.parse(localStorage.getItem('customer-dropdown-size')!).h).toBe(310);
  });

  it('removes the portal when its form is hidden or locked, including an active inline editor', () => {
    const { rerender } = render(<Fixture />);
    fireEvent.mouseDown(screen.getByTitle(translate('ja-JP', 'ui.customerSearch.editFeaturesTitle')));
    rerender(<Fixture enabled={false} />);
    expect(document.body.querySelector('[data-customer-dropdown-layer="anchored"]')).toBeNull();
    expect(document.querySelector('input[type="file"]')).toBeTruthy();
    expect(customerApi.update).not.toHaveBeenCalled();
  });

  it('keeps an inline editor retained after keyboard blur underneath a subsequently opened modal', () => {
    const { rerender } = render(<><Fixture /></>);
    fireEvent.mouseDown(screen.getByTitle(translate('ja-JP', 'ui.customerSearch.editFeaturesTitle')));
    const field = screen.getByPlaceholderText(translate('ja-JP', 'ui.customerSearch.edit.featuresPlaceholder'));
    field.focus();
    fireEvent.keyDown(field, { key: 'Tab' });
    fireEvent.blur(field);
    // Opening by keyboard does not run the editor's outside-mousedown handler.
    rerender(<><Fixture visible={false} /><Modal title="登録番号を確認" onClose={vi.fn()}>
      <input aria-label="登録番号" />
    </Modal></>);
    expect(screen.getByPlaceholderText(translate('ja-JP', 'ui.customerSearch.edit.featuresPlaceholder'))).toBeTruthy();
    const backdrop = screen.getByRole('dialog').parentElement!;
    const modalZIndex = Number(backdrop.className.match(/z-\[(\d+)\]/)?.[1]);
    expect(modalZIndex).toBeGreaterThan(0);
    expect(Number(layer().style.zIndex)).toBeLessThan(modalZIndex);
  });

  it('keeps every hover photo inside a fitted portal near the bottom-right corner', () => {
    render(<Fixture results={[{ ...customer, photo: JSON.stringify(['photo-a', 'photo-b', 'photo-c']) }]} />);
    const thumb = screen.getByAltText('佐藤').parentElement!;
    vi.spyOn(thumb, 'getBoundingClientRect').mockReturnValue(rect(1230, 460, 36, 36));
    fireEvent.mouseEnter(thumb);
    const previews = document.body.querySelectorAll<HTMLElement>('[data-customer-dropdown-layer="anchored"]');
    expect(previews).toHaveLength(2);
    const preview = previews[1];
    expect(preview.parentElement).toBe(document.body);
    expect(preview.style.visibility).toBe('visible');
    expect(preview.style.zIndex).toBe(layer().style.zIndex);
    expect(parseFloat(preview.style.left)).toBeGreaterThanOrEqual(8);
    expect(parseFloat(preview.style.left) + parseFloat(preview.style.width)).toBeLessThanOrEqual(1272);
    expect(parseFloat(preview.style.top) + parseFloat(preview.style.height)).toBeLessThanOrEqual(792);
    expect(preview.querySelectorAll('img')).toHaveLength(3);
  });
});
