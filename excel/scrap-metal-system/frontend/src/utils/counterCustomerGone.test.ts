import { describe, expect, it } from 'vitest';
import {
  COUNTER_CUSTOMER_GONE_CANCEL_REASON, CounterCustomerGoneError, counterCustomerGoneCancelSettled,
  counterCustomerGoneToastId, isCounterCustomerGoneError, isStoredDocumentChanged,
} from './counterCustomerGone';

const axiosLike = (status: number, data: Record<string, unknown> = {}) =>
  Object.assign(new Error(`Request failed with status code ${status}`), { isAxiosError: true, response: { status, data } });

describe('🔴 受付のお客様が消えた（裁定〔仮番〕・大王 11-18 卡答 C）', () => {
  it('明細の 409 は STORED_DOCUMENT_CHANGED の符号だけを拾う（文言では判断しない）', () => {
    expect(isStoredDocumentChanged(axiosLike(409, { code: 'STORED_DOCUMENT_CHANGED', message: '採用した旧写しの預かりがありません' }))).toBe(true);
    expect(isStoredDocumentChanged(axiosLike(409, { code: 'COUNTER_SESSION_CLOSED' }))).toBe(false);
    expect(isStoredDocumentChanged(axiosLike(409, { message: '採用した旧写しの預かりがありません' }))).toBe(false);
    expect(isStoredDocumentChanged(axiosLike(400, { code: 'STORED_DOCUMENT_CHANGED' }))).toBe(false);
    expect(isStoredDocumentChanged(new Error('x'))).toBe(false);
    expect(isStoredDocumentChanged(null)).toBe(false);
  });

  it('知らせ済みの印は専用の型で運ぶ（呼び手はこれを見て重ねて toast を出さない）', () => {
    const e = new CounterCustomerGoneError('gone');
    expect(isCounterCustomerGoneError(e)).toBe(true);
    expect(e).toBeInstanceOf(Error);
    expect(e.message).toBe('gone');
    expect(isCounterCustomerGoneError(new Error('gone'))).toBe(false);
    expect(isCounterCustomerGoneError(axiosLike(409, { code: 'STORED_DOCUMENT_CHANGED' }))).toBe(false);
  });

  it('知らせは受付ごとに 1 枚（同じ id で差し替わり、別の受付とは混ざらない）', () => {
    expect(counterCustomerGoneToastId('sess-A')).toBe(counterCustomerGoneToastId('sess-A'));
    expect(counterCustomerGoneToastId('sess-A')).not.toBe(counterCustomerGoneToastId('sess-B'));
  });

  it('取消の理由は予約の「RST:」で始めない（後端が 400 で断る）', () => {
    expect(COUNTER_CUSTOMER_GONE_CANCEL_REASON.startsWith('RST:')).toBe(false);
    expect(COUNTER_CUSTOMER_GONE_CANCEL_REASON.length).toBeGreaterThan(0);
  });

  it('取消が 404（もう終わっている受付）なら、そのままやり直してよい。他の失敗では止めて言う', () => {
    expect(counterCustomerGoneCancelSettled(axiosLike(404, { message: '取り消せる受付が見つかりません' }))).toBe(true);
    expect(counterCustomerGoneCancelSettled(axiosLike(403))).toBe(false);
    expect(counterCustomerGoneCancelSettled(axiosLike(500))).toBe(false);
    expect(counterCustomerGoneCancelSettled(new Error('network'))).toBe(false);
  });
});
