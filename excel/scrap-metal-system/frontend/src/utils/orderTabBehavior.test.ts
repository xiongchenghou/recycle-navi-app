import { beforeEach, describe, expect, it } from 'vitest';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { getVisualState, needsTabCloseConfirmation, normalizeTabOrder } from './slipTabState';
import type { SlipTabState } from '../types';

const store = () => useSlipTabStore.getState();
const active = () => store().tabs.find(tab => tab.id === store().activeTabId)!;
beforeEach(() => store().closeAllTabs());

describe('stable order workbench', () => {
  it('keeps user ordering and the original input strings during edits and save-status updates', () => {
    const a = active().id;
    store().addTab(); const b = active().id;
    store().reorderTabs([b, a]);
    store().updateTabItem(a, 0, { productName: '鉄', grossWeight: '1.', unitPrice: '-' });
    store().setSlipStatus(b, 'PRINTED');
    expect(store().tabOrder).toEqual([b, a]);
    expect(store().tabs.find(tab => tab.id === a)?.items[0]).toMatchObject({ grossWeight: '1.', unitPrice: '-' });
  });

  it('closes to the right neighbour, then left, and keeps a fresh final tab', () => {
    const a = active().id;
    store().addTab(); const b = active().id;
    store().addTab(); const c = active().id;
    store().setActiveTab(b); store().closeTab(b);
    expect(store().activeTabId).toBe(c);
    store().closeTab(c); expect(store().activeTabId).toBe(a);
    store().closeTab(a); expect(store().tabs).toHaveLength(1);
    expect(active().id).not.toBe(a);
    expect(active().isDirty).toBe(false);
  });

  it('persists explicit order and selection across draft restoration without changing content', () => {
    const a = active().id; store().updateTabField(a, 'customerName', '青葉');
    store().addTab(); const b = active().id; store().updateTabField(b, 'customerName', '森田');
    store().reorderTabs([b, a]); store().setActiveTab(a);
    const draft = store().getDraftData();
    expect(draft.tabOrder).toEqual([b, a]);
    store().closeAllTabs(); store().restoreFromDraft(draft);
    expect(store().tabOrder).toEqual([b, a]); expect(store().activeTabId).toBe(a);
    expect(store().tabs.find(tab => tab.id === b)?.customerName).toBe('森田');
  });

  it('repairs stale/duplicate order ids and ignores invalid activation', () => {
    const a = active().id; store().addTab(); const b = active().id;
    expect(normalizeTabOrder(store().tabs, [b, 'gone', b])).toEqual([b, a]);
    store().reorderTabs([b, 'gone', b]); expect(store().tabOrder).toEqual([b, a]);
    store().setActiveTab('gone'); expect(store().activeTabId).toBe(b);
  });

  it.each(['addTab', 'addTabFromCopy'] as const)('dismisses a hidden product selector when %s activates a new order', action => {
    const a = active().id; store().setShowProductSelector(a, 0);
    if (action === 'addTab') store().addTab();
    else store().addTabFromCopy({ customerName: '森田', plateNo: '1234', region: '' });
    expect(store().tabs.find(tab => tab.id === a)?.showProductSelector).toBeNull();
  });
});

describe('content and close status share the same meaning', () => {
  it.each(['remarks', 'emptyWeight', 'dustRate', 'weightDeduction'] as const)('does not present %s-only input as an empty order', field => {
    if (field === 'remarks') store().updateTabField(active().id, 'remarks', '受取待ち');
    else store().updateTabItem(active().id, 0, { [field]: '1' });
    expect(getVisualState(active())).toBe('partial');
    expect(needsTabCloseConfirmation(active())).toBe(true);
  });

  it('closes a clean server draft directly and still protects later modifications', () => {
    const draft: SlipTabState = { ...active(), customerName: '森田', serverDraftId: 12, isDirty: false };
    expect(getVisualState(draft)).toBe('drafted');
    expect(needsTabCloseConfirmation(draft)).toBe(false);
    expect(needsTabCloseConfirmation({ ...draft, isDirty: true })).toBe(true);
    expect(needsTabCloseConfirmation({ ...draft, serverDraftId: null })).toBe(true);
  });

  it.each(['PRINTED', 'LEDGER_CONFIRMED', 'VOID'] as const)(
    'does not offer a second save when a locked %s slip has an incidental dirty bit',
    slipStatus => {
      expect(needsTabCloseConfirmation({
        ...active(), customerName: '森田', savedSlipId: 9, slipStatus, isDirty: true,
      })).toBe(false);
    },
  );

  it('still protects real unsaved edits while the slip is editable', () => {
    expect(needsTabCloseConfirmation({
      ...active(), customerName: '森田', savedSlipId: 9, slipStatus: 'SAVED', isDirty: true,
    })).toBe(true);
  });
});
