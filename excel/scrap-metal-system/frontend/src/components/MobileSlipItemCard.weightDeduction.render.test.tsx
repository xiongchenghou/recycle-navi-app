// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MobileSlipItemCard from './MobileSlipItemCard';
import { useLayoutStore } from '../stores/useLayoutStore';
import { emptySlipFormItem, type Product, type Slip, type SlipFormItem } from '../types';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { calculateLine } from '../utils/calculation';
import { buildProductPatchPure } from '../utils/productPatch';

const product = (deduction: number): Product => ({
  id: deduction + 100,
  name: `検証用商品${deduction}`,
  unitPrice: 250,
  category: '鉄類',
  dustRate: 5,
  defaultWeightDeduction: deduction,
  priceDirection: 'flat',
});

function recalculate(item: SlipFormItem): SlipFormItem {
  const line = calculateLine(
    Number(item.grossWeight), Number(item.emptyWeight), Number(item.dustRate),
    Number(item.weightDeduction), Number(item.unitPrice),
  );
  return { ...item, dustDeduction: String(line.dustDeduction), netWeight: String(line.netWeight), amount: String(line.amount) };
}

// 実カードの onChange → 再計算 → 実商品 patch を通す。手入力の印はテストで先に付けない。
function EntryHarness() {
  const [item, setItem] = useState(() => {
    const initial = { ...emptySlipFormItem(), grossWeight: '100', emptyWeight: '0' };
    return recalculate({ ...initial, ...buildProductPatchPure(product(10), initial, 'PURCHASE', null) });
  });
  return <>
    <MobileSlipItemCard item={item} index={0} active isLocked={false} detailOpen
      onUpdate={(_index, patch) => setItem(current => recalculate({ ...current, ...patch }))}
      onClear={() => {}} onOpenProductSelector={() => {}} onProductNameInput={() => {}}
      guardEdit={() => true} />
    {[5, 0, 10].map(deduction => <button key={deduction} type="button"
      onClick={() => setItem(current => recalculate({
        ...current, ...buildProductPatchPure(product(deduction), current, 'PURCHASE', null),
      }))}>商品{deduction}を選び直す</button>)}
    <output aria-label="計算結果">{`${item.netWeight} kg / ${item.amount} 円`}</output>
  </>;
}

function savedSlip(deduction = 0, status: Slip['status'] = 'SAVED'): Slip {
  return {
    id: 442, slipNo: 90442, transactionDate: '2026-10-01T10:00:00',
    customerName: '合成442再読込', plateNo: '0', region: '', operatorName: '合成検証', remarks: '',
    totalNetWeight: 95 - deduction, totalAmount: (95 - deduction) * 250,
    taxAmount: deduction === 0 ? 2159 : 2000, status, printedAt: null, ledgerConfirmedAt: null,
    items: [{ id: 4421, lineNo: 1, productId: 110, productName: '検証用商品10',
      grossWeight: 100, emptyWeight: 0, dustRate: 5, dustDeduction: 5, weightDeduction: deduction,
      netWeight: 95 - deduction, unitPrice: 250, amount: (95 - deduction) * 250 }],
  };
}

// 履歴の実 hydrate と実 store 再計算を通す。表示の再読込だけでなく、再選択後の額を見る。
function SavedEntryHarness({ index = 0 }: { index?: number }) {
  const tab = useSlipTabStore(state => state.tabs.find(candidate => candidate.id === state.activeTabId)!);
  const item = tab.items[index];
  return <>
    <MobileSlipItemCard item={item} index={index} active isLocked={false} detailOpen
      onUpdate={(row, patch) => useSlipTabStore.getState().updateTabItem(tab.id, row, patch)}
      onClear={() => useSlipTabStore.getState().clearTabItemRow(tab.id, index)}
      onOpenProductSelector={() => {}} onProductNameInput={() => {}} guardEdit={() => true} />
    <button type="button" onClick={() => useSlipTabStore.getState().updateTabItem(tab.id, index,
      buildProductPatchPure(product(10), item, 'PURCHASE', null))}>保存済み商品を選び直す</button>
    <output aria-label="計算結果">{`${item.netWeight} kg / ${item.amount} 円`}</output>
  </>;
}

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  useSlipTabStore.getState().closeAllTabs();
});
afterEach(cleanup);
const deductionInput = () => screen.getByRole('textbox', { name: '重量引（kg）' }) as HTMLInputElement;

describe('mobile manual weight deduction survives product reselection', () => {
  it.each(['0', ''])('keeps manually entered %j after blur and repeated product defaults', manual => {
    render(<EntryHarness />);
    expect(deductionInput().value).toBe('10');
    expect(screen.getByLabelText('計算結果').textContent).toBe('85 kg / 21250 円');
    fireEvent.change(deductionInput(), { target: { value: manual } });
    fireEvent.blur(deductionInput());
    expect(screen.getByLabelText('計算結果').textContent).toBe('95 kg / 23750 円');
    for (const deduction of [10, 5, 0, 10]) {
      fireEvent.click(screen.getByRole('button', { name: `商品${deduction}を選び直す` }));
      expect(deductionInput().value).toBe(manual);
      expect(screen.getByLabelText('計算結果').textContent).toBe('95 kg / 23750 円');
    }
  });

  it('still replaces untouched automatic deductions and preserves positive manual input', () => {
    render(<EntryHarness />);
    fireEvent.click(screen.getByRole('button', { name: '商品5を選び直す' }));
    expect(deductionInput().value).toBe('5');
    expect(screen.getByLabelText('計算結果').textContent).toBe('90 kg / 22500 円');
    fireEvent.change(deductionInput(), { target: { value: '7' } });
    fireEvent.click(screen.getByRole('button', { name: '商品10を選び直す' }));
    expect(deductionInput().value).toBe('7');
    expect(screen.getByLabelText('計算結果').textContent).toBe('88 kg / 22000 円');
  });

  it('does not turn an unrelated weight edit into a manual deduction', () => {
    render(<EntryHarness />);
    fireEvent.change(screen.getByRole('textbox', { name: '総重量（kg）' }), { target: { value: '120' } });
    fireEvent.click(screen.getByRole('button', { name: '商品5を選び直す' }));
    expect(deductionInput().value).toBe('5');
    expect(screen.getByLabelText('計算結果').textContent).toBe('109 kg / 27250 円');
  });

  it('does not update a deduction when the edit guard denies it', () => {
    const onUpdate = vi.fn();
    render(<MobileSlipItemCard item={{ ...emptySlipFormItem(), weightDeduction: '10' }}
      index={0} active isLocked={false} detailOpen onUpdate={onUpdate}
      onClear={() => {}} onOpenProductSelector={() => {}} onProductNameInput={() => {}}
      guardEdit={() => false} />);
    fireEvent.change(deductionInput(), { target: { value: '0' } });
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it.each(['SAVED', 'PRINTED'] as const)('preserves saved zero after history reopens %s and the product is reselected', status => {
    useSlipTabStore.getState().addTabFromSlip(savedSlip(0, status));
    if (status === 'PRINTED') {
      useSlipTabStore.getState().setSlipStatus(useSlipTabStore.getState().activeTabId, 'SAVED');
    }
    render(<SavedEntryHarness />);
    expect(screen.getByLabelText('計算結果').textContent).toBe('95 kg / 23750 円');
    fireEvent.click(screen.getByRole('button', { name: '保存済み商品を選び直す' }));
    expect(deductionInput().value).toBe('0');
    expect(screen.getByLabelText('計算結果').textContent).toBe('95 kg / 23750 円');
  });

  it('keeps the saved positive deduction rather than replacing it with todays default', () => {
    useSlipTabStore.getState().addTabFromSlip(savedSlip(7));
    render(<SavedEntryHarness />);
    fireEvent.click(screen.getByRole('button', { name: '保存済み商品を選び直す' }));
    expect(deductionInput().value).toBe('7');
    expect(screen.getByLabelText('計算結果').textContent).toBe('88 kg / 22000 円');
  });

  it('still applies the master default to a new row', () => {
    render(<SavedEntryHarness />);
    fireEvent.click(screen.getByRole('button', { name: '保存済み商品を選び直す' }));
    expect(deductionInput().value).toBe('10');
  });

  it('applies the default again after the saved row is explicitly cleared', () => {
    useSlipTabStore.getState().addTabFromSlip(savedSlip());
    render(<SavedEntryHarness />);
    fireEvent.click(screen.getByRole('button', { name: '✕' }));
    fireEvent.click(screen.getByRole('button', { name: '保存済み商品を選び直す' }));
    expect(deductionInput().value).toBe('10');
  });

  it('also preserves a saved zero on a hydrated continuation page', () => {
    const continuation = { ...savedSlip(), id: 443, slipNo: 90443 };
    useSlipTabStore.getState().addTabFromSlip(savedSlip(7), { continuation: [continuation] });
    render(<SavedEntryHarness index={1} />);
    fireEvent.click(screen.getByRole('button', { name: '保存済み商品を選び直す' }));
    expect(deductionInput().value).toBe('0');
    expect(screen.getByLabelText('計算結果').textContent).toBe('95 kg / 23750 円');
  });
});
