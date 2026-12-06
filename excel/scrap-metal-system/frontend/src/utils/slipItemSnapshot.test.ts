import { beforeEach, describe, expect, it } from 'vitest';
import { emptySlipFormItem, type Slip, type SlipFormItem, type SlipItem } from '../types';
import { applySavedItems, isCurrentCustomerSelection } from './slipTabState';
import { entryItemUnit } from './slipEntryUnits';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { buildUndoPatch, diffTabContent } from './slipEditLog';

const row = (key: string, name = 'タイヤ'): SlipFormItem => ({ ...emptySlipFormItem(),
  clientItemKey: key, productName: name, productId: name === 'タイヤ' ? 2 : 1,
  grossWeight: '3', netWeight: '3', unitPrice: '10', amount: '30',
});

describe('unit snapshots through real store transitions', () => {
  const store = () => useSlipTabStore.getState();
  const active = () => store().tabs.find(tab => tab.id === store().activeTabId)!;
  const slip = (): Slip => ({ id: 51, slipNo: 901, version: 0, status: 'SAVED',
    customerName: '単位テスト', plateNo: '8201', slipType: 'PURCHASE',
    items: [saved(row('a'), 101)], totalAmount: 30, taxAmount: 3,
  } as Slip);
  beforeEach(() => store().closeAllTabs());

  it('opens with the server snapshot and preserves its unit when copied as a complete historical slip', () => {
    store().addTabFromSlip(slip());
    expect(active().items[0]).toMatchObject({ itemId: 101, unit: '本' });
    expect(active().savedItemIds).toEqual([101]);
    store().addTabFromSlipCopy(slip());
    expect(active().items[0].itemId).toBeUndefined();
    expect(active().items[0].unit).toBe('本');
    expect(active().savedItemIds).toBeUndefined();
  });

  it('keeps quantity edits in flight dirty, then saves the same row identity again', () => {
    store().updateTabItem(active().id, 0, row('a'));
    store().markTabSaving(active().id, true);
    const sent = active().items;
    store().updateTabItem(active().id, 0, { grossWeight: '5' });
    store().markTabSaved(active().id, 51, 901, { items: [saved(sent[0], 101)], submittedItems: sent });
    expect(active().items[0]).toMatchObject({ grossWeight: '5', amount: '50', itemId: 101, unit: '本' });
    expect(active().isDirty).toBe(true);
    store().markTabSaving(active().id, true);
    const second = active().items;
    store().markTabSaved(active().id, 51, 901, { submittedItems: second,
      items: [{ ...saved(second[0], 101), grossWeight: 5, netWeight: 5, amount: 50 }] });
    expect(active().isDirty).toBe(false);
    expect(active().items[0].itemId).toBe(101);
  });

  it('restores a replaced product snapshot through undo before saving', () => {
    store().addTabFromSlip(slip());
    const before = active();
    store().updateTabItem(before.id, 0, { productName: '鉄', productId: 1 });
    const after = active();
    expect(after.items[0].itemId).toBeUndefined();
    expect(after.items[0].unit).toBeUndefined();
    const [edit] = diffTabContent([before], [after], { at: 1, nextId: 1, generationOf: () => 0 });
    const patch = buildUndoPatch(edit);
    for (const item of patch.items) store().updateTabItem(before.id, item.row, item.changes);
    expect(active().items[0]).toMatchObject({ productName: 'タイヤ', itemId: 101, unit: '本' });
  });

  it('does not bind an old response after selecting A, then B, then A while saving', () => {
    store().addTabFromSlip(slip());
    store().markTabSaving(active().id, true);
    const sent = active().items;
    store().updateTabItem(active().id, 0, { productName: '鉄', productId: 1 });
    store().updateTabItem(active().id, 0, { productName: 'タイヤ', productId: 2 });
    store().markTabSaved(active().id, 51, 901, { items: [saved(sent[0], 101)], submittedItems: sent });
    expect(active().items[0].itemId).toBeUndefined();
    expect(active().items[0].unit).toBeUndefined();
    expect(active().isDirty).toBe(true);
    expect(entryItemUnit(active().items[0], [{ name: 'タイヤ', unit: 'kg' }])).toBe('kg');
  });

  it('does not revive a deleted-and-saved row ID through an older undo payload', () => {
    store().addTabFromSlip(slip());
    store().markTabSaved(active().id, 51, 901, { items: [], submittedItems: [] });
    store().updateTabItem(active().id, 0, { ...row('restored'), itemId: 101, unit: '本' });
    expect(active().items[0].itemId).toBeUndefined();
    expect(active().items[0].unit).toBeUndefined();
  });

  it('does not add input-history entries when only local/server identity is attached', () => {
    store().updateTabItem(active().id, 0, row('a'));
    const before = active();
    store().markTabSaving(before.id, true);
    const sent = active().items;
    store().markTabSaved(before.id, 51, 901, { items: [saved(sent[0], 101)], submittedItems: sent });
    expect(diffTabContent([before], [active()], { at: 1, nextId: 1, generationOf: () => 0 })).toEqual([]);
  });

  it('opens a server draft as a new order without importing saved row identities', () => {
    store().addTabFromDraft(7, 0, JSON.stringify({ tab: {
      savedSlipId: 51, savedItemIds: [101], items: [{ ...row('old'), itemId: 101, unit: '本' }],
    } }));
    expect(active().savedSlipId).toBeNull();
    expect(active().savedItemIds).toBeUndefined();
    expect(active().items[0]).toMatchObject({ productName: 'タイヤ', grossWeight: '3' });
    expect(active().items[0].itemId).toBeUndefined();
    expect(active().items[0].unit).toBeUndefined();
  });

  it('keeps header edits made during saving dirty and does not restore an older transaction type', () => {
    store().addTabFromSlip(slip());
    store().markTabSaving(active().id, true);
    const sent = active();
    store().updateTabFields(sent.id, { remarks: '保存中の追記', slipType: 'SALE', taxRate: 8 });
    store().markTabSaved(sent.id, 51, 901, { items: [saved(sent.items[0], 101)], submittedItems: sent.items,
      submittedHeader: sent, slipType: 'PURCHASE', taxRate: 10, totalAmount: 30, taxAmount: 3 });
    expect(active()).toMatchObject({ remarks: '保存中の追記', slipType: 'SALE', taxRate: 8, isDirty: true,
      totalAmount: 32, taxAmount: 2 });
  });

  it('keeps a remarks-only edit dirty while accepting the unchanged customer tax result', () => {
    store().addTabFromSlip(slip());
    store().updateTabFields(active().id, { slipType: 'SALE', taxRate: undefined });
    store().markTabSaving(active().id, true);
    const sent = active();
    store().updateTabField(sent.id, 'remarks', '追加メモ');
    store().markTabSaved(sent.id, 51, 901, { items: [saved(sent.items[0], 101)], submittedItems: sent.items,
      submittedHeader: sent, slipType: 'SALE', taxRate: 8, totalAmount: 32, taxAmount: 2 });
    expect(active()).toMatchObject({ remarks: '追加メモ', taxRate: 8, isDirty: true, totalAmount: 32, taxAmount: 2 });
  });

  it('accepts a registered customer only while that customer and vehicle selection still match', () => {
    const sent = active();
    expect(isCurrentCustomerSelection({ ...sent, remarks: '入力継続' }, sent)).toBe(true);
    expect(isCurrentCustomerSelection({ ...sent, customerId: 99 }, sent)).toBe(false);
    expect(isCurrentCustomerSelection({ ...sent, customerName: '別のお客様' }, sent)).toBe(false);
    expect(isCurrentCustomerSelection({ ...sent, plateNo: '9999' }, sent)).toBe(false);
    expect(isCurrentCustomerSelection(undefined, sent)).toBe(false);
  });
});
const saved = (item: SlipFormItem, id: number, unit = '本'): SlipItem => ({
  id, lineNo: 1, productId: item.productId, productName: item.productName,
  grossWeight: 3, emptyWeight: 0, dustRate: 0, dustDeduction: 0, weightDeduction: 0,
  netWeight: 3, unitPrice: 10, amount: 30, unit,
} as SlipItem);

describe('saved item identity and recorded units', () => {
  it('uses the recorded unit after a master change, including unknown legacy units', () => {
    const master = [{ name: 'タイヤ', unit: 'kg' }];
    expect(entryItemUnit({ ...row('a'), itemId: 11, unit: '本' }, master)).toBe('本');
    // 記録の無い保存済みの行は今日の主档を見ない。空は紙（UnitRule）・OCR と同じ snapshotUnit の規則（タイヤ＝本・他＝kg）
    expect(entryItemUnit({ ...row('a', '容器'), itemId: 11, unit: null }, [{ name: '容器', unit: '個' }])).toBe('kg');
    expect(entryItemUnit({ ...row('a'), itemId: 11, unit: null }, [{ name: 'タイヤ', unit: 'kg' }])).toBe('本');
    expect(entryItemUnit(row('a'), master)).toBe('kg');
  });

  it('🔴 送らなかった行は消えた明細の id を持ち続けない（次の保存が「明細IDが無い」で 400 にならない）', () => {
    const kept = { ...row('kept'), itemId: 101 };
    const blank: SlipFormItem = { ...row('blank'), itemId: 102, unit: '個', unitPrice: '', amount: '' };
    const result = applySavedItems([kept, blank], [saved(kept, 101)], [kept, blank]);
    expect(result.items[0].itemId).toBe(101);
    expect(result.items[1]).toMatchObject({ itemId: undefined, unit: undefined, clientItemKey: undefined, productName: blank.productName, grossWeight: blank.grossWeight });
  });

  it('送らなかった行でも応答に在る id と別の 1 枚（続き伝票）の id はそのまま', () => {
    const blank: SlipFormItem = { ...row('blank'), itemId: 102, unitPrice: '', amount: '' };
    expect(applySavedItems([blank], [saved(blank, 102)]).items[0].itemId).toBe(102);
    expect(applySavedItems([blank], [], undefined, new Set([5])).items[0].itemId).toBe(102);
  });

  it('🔴 切替で入れた売値の印は保存しても残る（保存した後でも買取へ戻せる）', () => {
    const sold: SlipFormItem = { ...row('sold'), itemId: 101, unitPrice: '48', saleSwitchPrice: '48' };
    expect(applySavedItems([sold], [saved(sold, 101)]).items[0].saleSwitchPrice).toBe('48');
  });

  it('attaches the server identity/unit but never overwrites a weight edited while first save is pending', () => {
    const sent = row('a');
    const current = { ...sent, grossWeight: '5', netWeight: '5', amount: '50' };
    const result = applySavedItems([current], [saved(sent, 101)], [sent]);
    expect(result.complete).toBe(false);
    expect(result.items[0]).toMatchObject({ itemId: 101, unit: '本', grossWeight: '5', amount: '50' });
  });

  it('matches the submitted row after an earlier row is deleted, even for identical products', () => {
    const a = row('a'); const b = row('b');
    const result = applySavedItems([b, emptySlipFormItem()], [saved(a, 101), saved(b, 102, '台')], [a, b]);
    expect(result.complete).toBe(false);
    expect(result.items[0]).toMatchObject({ itemId: 102, unit: '台' });
    expect(result.items[1].itemId).toBeUndefined();
  });

  it('keeps a replaced product independent from an older save response', () => {
    const sent = row('a'); const replacement = row('a', '鉄');
    const result = applySavedItems([replacement], [saved(sent, 101)], [sent]);
    expect(result.complete).toBe(false);
    expect(result.items[0]).toEqual(replacement);
  });

  it('does not attach a response to a newly added lookalike row', () => {
    const sent = row('a'); const replacement = row('new');
    const result = applySavedItems([replacement], [saved(sent, 101)], [sent]);
    expect(result.complete).toBe(false);
    expect(result.items[0].itemId).toBeUndefined();
  });

  it('keeps new and reordered rows dirty while safely attaching matching identities', () => {
    const a = row('a'); const b = row('b'); const newRow = row('new');
    const result = applySavedItems([b, a, newRow], [saved(a, 101), saved(b, 102, '台')], [a, b]);
    expect(result.complete).toBe(false);
    expect(result.items.map(item => item.itemId)).toEqual([102, 101, undefined]);
  });

  it('does not clear dirty when only the submitted row order changed', () => {
    const a = row('a'); const b = row('b');
    expect(applySavedItems([b, a], [saved(a, 101), saved(b, 102)], [a, b]).complete).toBe(false);
  });

  it('retains the same identity after a second successful save', () => {
    const a = { ...row('a'), itemId: 101, unit: '本' };
    const result = applySavedItems([a], [saved(a, 101)], [a]);
    expect(result.complete).toBe(true);
    expect(result.items[0]).toMatchObject({ itemId: 101, unit: '本' });
  });

  it('preserves a known snapshot when a partial same-row response omits its unit', () => {
    const a = { ...row('a'), itemId: 101, unit: '本' };
    expect(applySavedItems([a], [{ ...saved(a, 101), unit: undefined }], [a]).items[0].unit).toBe('本');
    expect(applySavedItems([a], [{ ...saved(a, 101), unit: null }], [a]).items[0].unit).toBeNull();
  });

  it('does not infer metadata from a mismatched legacy positional response', () => {
    const a = row('a');
    const current = { ...a, grossWeight: '5', netWeight: '5', amount: '50' };
    expect(applySavedItems([current], [saved(a, 101)]).items[0].itemId).toBeUndefined();
  });
});

describe('続き伝票（BOARD #34）: 1 枚分の応答は、その 1 枚に載せた行だけへ書き戻す', () => {
  it('2 枚目の応答が 1 枚目の行へ入らない・1 枚目の行は触られない', () => {
    const a = row('a'); const b = row('b'); const c = row('c');
    const second = applySavedItems([a, b, c], [saved(c, 301)], [c], new Set([2]));
    expect(second.complete).toBe(true);
    expect(second.items[0].itemId).toBeUndefined();
    expect(second.items[1].itemId).toBeUndefined();
    expect(second.items[2]).toMatchObject({ itemId: 301 });
  });

  it('陽性対照: 行を絞らなければ、応答の数が合わないので complete=false（従来の 1 枚の扱い）', () => {
    const a = row('a'); const b = row('b'); const c = row('c');
    expect(applySavedItems([a, b, c], [saved(c, 301)], [c]).complete).toBe(false);
  });
});
