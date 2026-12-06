import { describe, it, expect } from 'vitest';
import type { SlipTabState } from '../types';
import { resolveSlipExit } from './slipExit';
import { translate, type TranslateParams, type TranslationKey } from '../i18n';
const jaT = (key: TranslationKey, params?: TranslateParams) => translate('ja-JP', key, params);

/** getVisualState が 'empty' になる最小のタブ（入力ゼロ・下書き無し） */
function emptyTab(id: string): SlipTabState {
  return {
    id, plateNo: '', customerName: '', region: '', operatorName: '', remarks: '',
    paymentMethod: 'CASH', items: [], totalAmount: 0, taxAmount: 0,
    isDirty: false, hasError: false, errorMessage: '', showProductSelector: null,
    saving: false, savedSlipId: null, savedSlipNo: null, savedSlipVersion: null,
    serverDraftId: null, serverDraftVersion: null, autoSaveStatus: 'idle',
    lastSavedAt: null, showPrint: false, createdAt: 0, slipStatus: 'INPUTTING',
    pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '',
  } as unknown as SlipTabState;
}

function usedTab(id: string): SlipTabState {
  return { ...emptyTab(id), plateNo: '8888' } as SlipTabState;
}

function doneTab(id: string): SlipTabState {
  return { ...emptyTab(id), plateNo: '8888', slipStatus: 'LEDGER_CONFIRMED' } as SlipTabState;
}

describe('resolveSlipExit — 完了伝票からの出口', () => {
  it('空きタブがあればそこへ誘導する（タブを増やさないのが自然）', () => {
    const tabs = [doneTab('a'), usedTab('b'), emptyTab('c')];
    const exit = resolveSlipExit(tabs, 'a', jaT);
    expect(exit).toEqual({ kind: 'switch', tabId: 'c', ordinal: 3, label: '空きタブへ（3枚目）' });
  });

  it('序数はタブの並び順で数える（1 始まり）', () => {
    const tabs = [emptyTab('x'), doneTab('a')];
    const exit = resolveSlipExit(tabs, 'a', jaT);
    expect(exit).toMatchObject({ kind: 'switch', tabId: 'x', ordinal: 1 });
  });

  it('空きタブが無ければ新規作成', () => {
    const tabs = [doneTab('a'), usedTab('b')];
    expect(resolveSlipExit(tabs, 'a', jaT)).toEqual({ kind: 'create', label: '新規伝票を作成' });
  });

  it('自分自身は候補にしない（完了タブが空判定に落ちても自分へは誘導しない）', () => {
    const tabs = [doneTab('a')];
    expect(resolveSlipExit(tabs, 'a', jaT).kind).toBe('create');
  });

  it('完了済みの他タブは空きではない（記帳済のタブへ送らない）', () => {
    const tabs = [doneTab('a'), doneTab('b')];
    expect(resolveSlipExit(tabs, 'a', jaT).kind).toBe('create');
  });

  it('入力途中のタブも空きではない（他人の入力を奪わない）', () => {
    const tabs = [doneTab('a'), usedTab('b')];
    expect(resolveSlipExit(tabs, 'a', jaT).kind).toBe('create');
  });

  it('空きが複数あれば最も手前を選ぶ', () => {
    const tabs = [doneTab('a'), emptyTab('m'), emptyTab('n')];
    expect(resolveSlipExit(tabs, 'a', jaT)).toMatchObject({ tabId: 'm', ordinal: 2 });
  });

  it('タブが 1 枚も無くても落ちない', () => {
    expect(resolveSlipExit([], 'a', jaT).kind).toBe('create');
  });
});
