// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import MobileSlipItemCard from './MobileSlipItemCard';
import type { SlipFormItem } from '../types';
import { useSlipTabStore } from '../stores/useSlipTabStore';
vi.mock('../i18n/useI18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }));
afterEach(cleanup);
const item: SlipFormItem = { productName: 'タイヤ大（16インチ以上・長い品名）', grossWeight: '10', emptyWeight: '', dustRate: '', weightDeduction: '', dustDeduction: '', netWeight: '10', unitPrice: '-500', amount: '-5000' };
const callbacks = () => ({ onUpdate: vi.fn(), onClear: vi.fn(), onOpenProductSelector: vi.fn(), onProductNameInput: vi.fn(), guardEdit: () => true });
describe('mobile order worksheet', () => {
  it.each([false, true])('commits only explicit mobile amount edits while the calculated amount changes (manual edit=%s)', manualEdit => {
    const live = () => useSlipTabStore.getState();
    live().closeAllTabs();
    const proofTabId = live().activeTabId;
    live().updateTabItem(proofTabId, 0, { productName: '検証用商品', grossWeight: '10', unitPrice: '250' });
    const row = () => live().getTab(proofTabId)!.items[0];
    function LiveMobileRow() {
      const currentRow = useSlipTabStore(state => state.tabs.find(tab => tab.id === proofTabId)!.items[0]);
      return <MobileSlipItemCard item={currentRow} index={0} active isLocked={false} detailOpen
        {...callbacks()} onUpdate={(index, updates) => live().updateTabItem(proofTabId, index, updates)} />;
    }
    const { container } = render(<LiveMobileRow />);
    const amount = container.querySelector<HTMLInputElement>('[data-entry-field="amount"]')!;
    expect(row()).toMatchObject({ netWeight: '10', unitPrice: '250', amount: '2500' });
    act(() => amount.focus());
    expect(document.activeElement).toBe(amount);
    expect(amount.value).toBe('2500');
    if (manualEdit) fireEvent.change(amount, { target: { value: '2495' } });
    else {
      act(() => live().updateTabItem(proofTabId, 0, { grossWeight: '10.02' }));
      expect(row()).toMatchObject({ netWeight: '10.02', unitPrice: '250', amount: '2505' });
      expect(document.activeElement).toBe(amount);
      expect(amount.value).toBe('2500');
    }
    act(() => amount.blur());
    expect(row().unitPrice).toBe(manualEdit ? '249.5' : '250');
    expect(row().amount).toBe(manualEdit ? '2495' : '2505');
    expect(container.querySelector<HTMLInputElement>('[data-entry-field="unitPrice"]')!.value).toBe(manualEdit ? '249.5' : '250');
  });

  it('keeps every label bound to its own order when row numbers repeat', () => {
    const a = callbacks();
    const { container } = render(<><MobileSlipItemCard item={item} index={0} active isLocked={false} {...a} /><MobileSlipItemCard item={item} index={0} active isLocked={false} {...a} /></>);
    const ids = [...container.querySelectorAll('input[id]')].map(el => el.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const label of container.querySelectorAll('label')) {
      expect(label.control?.closest('[data-mobile-editor]')).toBe(label.closest('[data-mobile-editor]'));
    }
  });
  it('shows long product, quantity, unit and negative amount in collapsed summary', () => {
    render(<MobileSlipItemCard item={item} index={6} active isLocked={false} expanded={false} productUnit="本" {...callbacks()} />);
    expect(screen.getByRole('button').textContent).toContain(item.productName);
    expect(screen.getByRole('button').textContent).toContain('本');
    expect(screen.getByRole('button').textContent).toContain('¥-5,000');
    expect(screen.queryByRole('textbox')).toBeNull();
  });
  it('expands a selected row without editing business values', () => {
    const c = callbacks(), onExpand = vi.fn();
    render(<MobileSlipItemCard item={item} index={6} active isLocked={false} expanded={false} onExpand={onExpand} {...c} />);
    fireEvent.click(screen.getByRole('button'));
    expect(onExpand).toHaveBeenCalledOnce();
    expect(c.onUpdate).not.toHaveBeenCalled();
  });
  it('typing a product remains independent from opening the product selector', () => {
    const c = callbacks();render(<MobileSlipItemCard item={item} index={0} active isLocked={false} {...c} />);
    fireEvent.change(screen.getByRole('textbox', { name: 'ui.slip.item.productLabel 1' }), { target: { value: '新しい品名' } });
    expect(c.onProductNameInput).toHaveBeenCalledWith(0, '新しい品名');
    expect(c.onOpenProductSelector).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'ui.slip.item.selectProduct' }));
    expect(c.onOpenProductSelector).toHaveBeenCalledWith(0);
  });
  it('keeps locked values readable and does not expose row clear or product selection', () => {
    const { container } = render(<MobileSlipItemCard item={item} index={0} active isLocked productUnit="本" {...callbacks()} />);
    for (const input of container.querySelectorAll('input')) expect(input.disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'ui.slip.item.selectProduct' })).toBeNull();
    expect(screen.getByDisplayValue('¥-5,000')).toBeTruthy();
  });
  it('collapsed rows disclose filled deductions rather than hiding them', () => {
    render(<MobileSlipItemCard item={{ ...item, emptyWeight: '2', dustRate: '5', weightDeduction: '1' }} index={1} active isLocked={false} expanded={false} {...callbacks()} />);
    const text = screen.getByRole('button').textContent;
    expect(text).toContain('ui.slip.item.tareWeight 2');
    expect(text).toContain('ui.slip.item.dustRate 5%');
    expect(text).toContain('ui.slip.item.weightDeduction 1');
  });
  it('shows an excessive-deduction warning in both editing and collapsed states', () => {
    const props = { item: { ...item, emptyWeight: '8', weightDeduction: '3' }, index: 0, active: true, isLocked: false, ...callbacks() };
    const { container, rerender } = render(<MobileSlipItemCard {...props} />);
    expect(container.querySelector('[aria-invalid="true"]')).toBeTruthy();
    expect(container.querySelector('.mobile-entry-item__validation')?.textContent).toBeTruthy();
    rerender(<MobileSlipItemCard {...props} expanded={false} />);
    expect(container.querySelector('.mobile-entry-summary__error')?.textContent).toBeTruthy();
  });
});
