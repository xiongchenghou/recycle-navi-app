import { beforeEach, describe, expect, it } from 'vitest';
import type { Slip } from '../types';
import { resolveCustomerSelectionPaymentMethod } from '../utils/entryPayment';
import { useSlipTabStore } from './useSlipTabStore';

const store = () => useSlipTabStore.getState();
const MONTHLY_JUDGED = { paymentDefaultConfirmed: true, defaultPaymentMethod: 'MONTHLY', hasMonthlyHistory: true };

const savedSlip = (paymentMethod: string, id = 90): Slip => ({
  id, slipNo: 100000 + id, transactionDate: '2026-10-01 10:00:00', customerName: '架空', plateNo: '8888', region: '',
  operatorName: '架空', remarks: '', printedAt: null, ledgerConfirmedAt: null, totalNetWeight: 0, totalAmount: 1000, taxAmount: 90,
  slipType: 'PURCHASE', status: 'SAVED', paymentMethod, version: 1,
  items: [{ id: 1, lineNo: 1, productName: '鉄', grossWeight: 10, emptyWeight: 0, dustRate: 0, dustDeduction: 0, weightDeduction: 0, netWeight: 10, unitPrice: 100, amount: 1000 }],
}) as unknown as Slip;

beforeEach(() => store().closeAllTabs());

/**
 * 付款方式の既定値（Q-20261008-18）は「操作員が手で決めた」付款方式を絶対に上書きしない。
 * すでに保存された伝票の付款方式は決まったもの＝操作員の選択として扱う（A の P1: 保存済み現金単に月結の客を選び直すと月結へ、
 * 日後払い・振込が現金へ静かに替わった）。
 */
describe('保存済み伝票・複製・下書きでも「付款方式は手で決めた」旗が付いている', () => {
  it.each(['CASH', 'MONTHLY', 'PAY_LATER', 'TRANSFER'])('🔴 保存済み（%s）を開くと旗が付き、客を選び直しても付款方式は変わらない', method => {
    store().addTabFromSlip(savedSlip(method));
    const tab = store().tabs.find(t => t.id === store().activeTabId)!;
    expect(tab.paymentMethod).toBe(method);
    expect(tab.paymentMethodPicked).toBe(true);
    // 履歴に月結のある客・無い客のどちらを選んでも変わらない
    expect(resolveCustomerSelectionPaymentMethod('PURCHASE', tab, MONTHLY_JUDGED)).toBe(method);
    expect(resolveCustomerSelectionPaymentMethod('PURCHASE', tab, { paymentDefaultConfirmed: true, defaultPaymentMethod: 'CASH' })).toBe(method);
  });
  it('🔴 整張の複製は旗も持ち越す（手で押した現金を、複製先で既定値に戻さない）', () => {
    const id = store().activeTabId;
    store().updateTabFields(id, { paymentMethod: 'CASH', paymentMethodPicked: true, customerName: '架空', plateNo: '1234', savedSlipId: 5 });
    expect(store().addTabFromTabCopy(id)).toBe(true);
    const copy = store().tabs.find(t => t.id === store().activeTabId)!;
    expect(copy.id).not.toBe(id);
    expect(copy.paymentMethodPicked).toBe(true);
  });
  it('🔴 下書きへ書いて戻しても旗が残る（手で押した現金が、再読込のあと月結に戻らない）', () => {
    const id = store().activeTabId;
    store().updateTabFields(id, { paymentMethod: 'CASH', paymentMethodPicked: true });
    const draft = JSON.parse(JSON.stringify(store().getDraftData()));
    store().closeAllTabs();
    store().restoreFromDraft(draft);
    const restored = store().tabs.find(t => t.id === id)!;
    expect(restored.paymentMethodPicked).toBe(true);
  });
  it('日後払い・振込は旗が無くても（旧い下書きなど）既定値で動かさない', () => {
    expect(resolveCustomerSelectionPaymentMethod('PURCHASE', { slipType: 'PURCHASE', paymentMethod: 'PAY_LATER' }, MONTHLY_JUDGED)).toBe('PAY_LATER');
    expect(resolveCustomerSelectionPaymentMethod('PURCHASE', { slipType: 'PURCHASE', paymentMethod: 'TRANSFER' }, { paymentDefaultConfirmed: true, defaultPaymentMethod: 'CASH' })).toBe('TRANSFER');
  });
});
