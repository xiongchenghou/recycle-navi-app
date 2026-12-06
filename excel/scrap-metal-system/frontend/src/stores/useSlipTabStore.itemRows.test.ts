import { beforeEach, describe, expect, it } from 'vitest';
import { useSlipTabStore } from './useSlipTabStore';
import { emptySlipFormItem } from '../types';
import type { Slip } from '../types';
import { isSubmittableItem } from '../utils/slipTabState';

const store = () => useSlipTabStore.getState();
const tab = () => store().getTab(store().activeTabId)!;
beforeEach(() => {
  useSlipTabStore.setState({ defaultItemRows: 3 });
  store().closeAllTabs();
});

describe('configurable order entry rows', () => {
  it('starts a new order with three empty rows instead of seven', () => {
    expect(tab().items).toHaveLength(3);
    expect(tab().items.every(item => item.productName === '')).toBe(true);
    expect(tab().isDirty).toBe(false);
  });

  it.each([3, 5, 7] as const)('new tabs and resets honor the selected %s-row preference', count => {
    useSlipTabStore.setState({ defaultItemRows: count });
    store().addTab();
    expect(tab().items).toHaveLength(count);
    store().updateTabItem(tab().id, 0, { productName: '鉄' });
    store().resetTabToNew(tab().id);
    expect(tab().items).toHaveLength(count);
    expect(tab().items.every(item => item.productName === '')).toBe(true);
  });

  it('appends exactly one empty row on the last row first meaningful edit, not on later edits', () => {
    const before = tab().items.length;
    const last = before - 1;
    store().updateTabItem(tab().id, last, { productName: '鉄' });
    expect(tab().items).toHaveLength(before + 1);
    store().updateTabItem(tab().id, last, { productName: 'アルミ', grossWeight: '10', unitPrice: '100' });
    expect(tab().items).toHaveLength(before + 1);
    expect(tab().items[last]).toMatchObject({ productName: 'アルミ', grossWeight: '10', amount: '1000' });
    expect(tab().items[last + 1].productName).toBe('');
    expect(tab().items.filter(isSubmittableItem)).toHaveLength(1);
  });

  it.each(['productName', 'grossWeight', 'emptyWeight', 'dustRate', 'weightDeduction', 'unitPrice'] as const)
    ('last-row %s input opens one spare row without requiring a complete saveable item', field => {
      const before = tab().items.length;
      store().updateTabItem(tab().id, before - 1, { [field]: field === 'productName' ? '鉄' : '0' });
      expect(tab().items).toHaveLength(before + 1);
    });

  it('whitespace, metadata-only updates and editing earlier rows do not append', () => {
    const before = tab().items.length;
    store().updateTabItem(tab().id, before - 1, { productName: '  ' });
    store().updateTabItem(tab().id, before - 1, { priceTaxMode: 'INCL' });
    store().updateTabItem(tab().id, 0, { productName: '鉄' });
    expect(tab().items).toHaveLength(before);
  });

  it('bulk-filled last rows keep OCR/manual content and add only one spare row', () => {
    const items = [1, 2, 3].map(n => ({ ...emptySlipFormItem(), productName: `合成${n}`, grossWeight: String(n), unitPrice: '100' }));
    store().updateTabFields(tab().id, { items });
    expect(tab().items).toHaveLength(4);
    expect(tab().items.slice(0, 3)).toEqual(items);
    store().updateTabFields(tab().id, { items: tab().items });
    expect(tab().items).toHaveLength(4);
  });

  it('restoring a full multi-row draft preserves every row and leaves one empty entry row', () => {
    const items = Array.from({ length: 10 }, (_, n) => ({ ...emptySlipFormItem(), productName: `合成${n}`, grossWeight: '10', unitPrice: '100' }));
    store().updateTabFields(tab().id, { items });
    const data = store().getDraftData();
    store().closeAllTabs();
    store().restoreFromDraft(data);
    const restored = store().getTab(data.activeTabId)!;
    expect(restored.items.slice(0, 10)).toEqual(items);
    expect(restored.items).toHaveLength(11);
    expect(restored.items[10].productName).toBe('');
  });

  it('lowering the preference preserves incomplete rows, other tabs and dirty state', () => {
    store().setDefaultItemRows(7);
    store().updateTabItem(tab().id, 6, { emptyWeight: '0' });
    const current = tab();
    const items = current.items;
    store().addTab();
    const other = tab();
    store().setActiveTab(current.id);
    store().setDefaultItemRows(3);
    expect(tab().items).toEqual(items);
    expect(tab().isDirty).toBe(true);
    expect(store().getTab(other.id)).toEqual(other);
  });

  it('invalid preferences are ignored and locked or saving orders are not resized', () => {
    store().setDefaultItemRows('5');
    expect(store().defaultItemRows).toBe(3);
    store().updateTabFields(tab().id, { slipStatus: 'LEDGER_CONFIRMED' });
    const lockedItems = tab().items;
    store().setDefaultItemRows(7);
    expect(tab().items).toEqual(lockedItems);
    store().closeAllTabs();
    store().markTabSaving(tab().id, true);
    const savingItems = tab().items;
    store().setDefaultItemRows(3);
    expect(tab().items).toEqual(savingItems);
  });

  it('server drafts preserve all OCR-filled rows instead of limiting them to the preference', () => {
    const items = Array.from({ length: 10 }, (_, n) => ({ ...emptySlipFormItem(), productName: `合成${n}` }));
    store().addTabFromDraft(123, 1, JSON.stringify({ tab: { ...tab(), items } }));
    expect(tab().items.slice(0, 10)).toEqual(items);
    expect(tab().items).toHaveLength(11);
  });

  it('opening or copying a full saved order preserves item IDs and provides an editable spare row', () => {
    const slip = { id: 8801, slipNo: 90801, slipType: 'PURCHASE', status: 'SAVED', items:
      Array.from({ length: 10 }, (_, n) => ({ id: n + 1, productName: `合成${n}`, grossWeight: 1, unitPrice: 100, amount: 100 })) } as Slip;
    store().addTabFromSlip(slip);
    expect(tab().items.slice(0, 10).map(item => item.itemId)).toEqual([1,2,3,4,5,6,7,8,9,10]);
    expect(tab().items).toHaveLength(11);
    store().addTabFromSlipCopy(slip);
    expect(tab().items.slice(0, 10).map(item => item.productName)).toEqual(slip.items.map(item => item.productName));
    expect(tab().items).toHaveLength(11);
    expect(tab().items[10].productName).toBe('');
  });

  it('リセットすると標签 ID は同じで秤の印だけ変わる（前の客の読数を次の伝票へ結ばない）', () => {
    const before = tab();
    expect(before.scaleRef).toBeTruthy();
    store().resetTabToNew(before.id);
    expect(tab().id).toBe(before.id);
    expect(tab().scaleRef).toBeTruthy();
    expect(tab().scaleRef).not.toBe(before.scaleRef);
  });
});
