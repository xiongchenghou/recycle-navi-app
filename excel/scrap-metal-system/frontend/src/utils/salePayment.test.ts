// @vitest-environment jsdom
//
// 売鉄記録の入金で 2 本目を立てないための置き場と判断（utils/salePayment）。
// ① 請求の鍵は頁を読み直しても残る（模块を読み直す＝F5 の代わり）
// ② 壊れた中身・使えない sessionStorage でも画面を止めない
// ③ 買主の入金窓が送れない条件（釦と submit が同じ答えを使う）
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buyerPaymentBlocked, salePaymentKeys, shortChoiceIn, shortFeeToSend, shortfallOf } from './salePayment';

const STORAGE_KEY = 'sale-ledger-pay-keys-v1';

beforeEach(() => { sessionStorage.clear(); });
afterEach(() => { vi.restoreAllMocks(); });

describe('salePaymentKeys — 買主ごとの入金の請求の鍵', () => {
  it('① 置いた鍵は sessionStorage に写り、模块を読み直しても（＝F5）同じ鍵が返る', async () => {
    salePaymentKeys.set(7, 'key-aaaa-0001');
    salePaymentKeys.set(8, 'key-bbbb-0002');
    expect(JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? '{}')).toEqual({ 7: 'key-aaaa-0001', 8: 'key-bbbb-0002' });
    vi.resetModules();
    const reloaded = (await import('./salePayment')).salePaymentKeys;
    expect(reloaded).not.toBe(salePaymentKeys);
    expect(reloaded.get(7)).toBe('key-aaaa-0001');
    expect(reloaded.keys().sort()).toEqual([7, 8]);
  });

  it('① 捨てた鍵は残らない。全部捨てたら置き場ごと消す', () => {
    salePaymentKeys.set(7, 'key-aaaa-0001');
    salePaymentKeys.set(8, 'key-bbbb-0002');
    salePaymentKeys.delete(7);
    expect(salePaymentKeys.get(7)).toBeUndefined();
    expect(salePaymentKeys.keys()).toEqual([8]);
    salePaymentKeys.delete(8);
    expect(sessionStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(salePaymentKeys.keys()).toEqual([]);
  });

  it('② 壊れた中身・形の違う鍵は「鍵なし」と同じ（投げない・後端へ変な鍵を送らない）', () => {
    sessionStorage.setItem(STORAGE_KEY, '{こわれた');
    expect(salePaymentKeys.keys()).toEqual([]);
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ 7: 'key-aaaa-0001', 8: 'short', x: 'key-cccc-0003', 9: 12345678, 10: 'has space 0001' }));
    expect(salePaymentKeys.keys()).toEqual([7]);
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(['key-aaaa-0001']));
    expect(salePaymentKeys.keys()).toEqual([]);
  });

  it('② sessionStorage へ書けない環境では頁の記憶で動く（従来どおり・投げない）', async () => {
    vi.resetModules();
    const fresh = (await import('./salePayment')).salePaymentKeys;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError'); });
    fresh.set(7, 'key-aaaa-0001');
    expect(fresh.get(7)).toBe('key-aaaa-0001');
    fresh.set(8, 'key-bbbb-0002');
    expect(fresh.keys().sort()).toEqual([7, 8]);
    fresh.delete(7);
    expect(fresh.keys()).toEqual([8]);
  });

  it('② sessionStorage が読むだけで投げる環境（閲覧制限など）でも頁の記憶で動く（投げない）', async () => {
    vi.resetModules();
    const fresh = (await import('./salePayment')).salePaymentKeys;
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('SecurityError'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('SecurityError'); });
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('SecurityError'); });
    expect(fresh.keys()).toEqual([]);
    expect(fresh.get(7)).toBeUndefined();
    fresh.set(7, 'key-aaaa-0001');
    expect(fresh.get(7)).toBe('key-aaaa-0001');
    fresh.delete(7);
    expect(fresh.keys()).toEqual([]);
  });
});

describe('buyerPaymentBlocked — 買主の入金窓が送れない条件', () => {
  const ready = { sending: false, sync: null, value: 1000, over: 0, dateError: false, slipCount: 1, shortUnchosen: false } as const;
  it('③ 額・日付・伝票が揃い、錠が無ければ送れる', () => {
    expect(buyerPaymentBlocked(ready)).toBe(false);
    expect(buyerPaymentBlocked({ ...ready, sync: undefined })).toBe(false);
  });
  it.each([
    ['この窓が送っている', { sending: true }],
    ['ほかの入口が送っている・返事の無かった入金を確かめている', { sync: 'syncing' }],
    ['残を読み直せていない', { sync: 'stale' }],
    ['額が読めない', { value: null }],
    ['額が 0', { value: 0 }],
    ['残を超えている', { over: 1 }],
    ['日付が違う', { dateError: true }],
    ['伝票を選んでいない', { slipCount: 0 }],
    ['少なく入ったのに扱いを選んでいない（261③）', { shortUnchosen: true }],
  ] as const)('③ %s → 送れない', (_name, patch) => {
    expect(buyerPaymentBlocked({ ...ready, ...patch })).toBe(true);
  });
});

describe('少なく入った差額の扱い（裁定 261③・人が 2 釦で選ぶ）', () => {
  it('差額は 0 < 入金 < 残 のときだけ（ちょうど・多い・未入力・0 は差額なし）', () => {
    expect(shortfallOf(118580, 119900)).toBe(1320);
    expect(shortfallOf(119900, 119900)).toBe(0);
    expect(shortfallOf(120000, 119900)).toBe(0);
    expect(shortfallOf(null, 119900)).toBe(0);
    expect(shortfallOf(0, 119900)).toBe(0);
  });
  it('既定は選んでいない（勝手に締めない）', () => {
    expect(shortChoiceIn(null, 1320, true)).toBeNull();
  });
  it('選んだ扱いは、選んだ時の差額のままのときだけ効く（額を打ち直したら選び直し）', () => {
    expect(shortChoiceIn({ kind: 'fee', diff: 1320 }, 1320, true)).toBe('fee');
    expect(shortChoiceIn({ kind: 'keep', diff: 1320 }, 1320, true)).toBe('keep');
    expect(shortChoiceIn({ kind: 'fee', diff: 1320 }, 1000, true)).toBeNull();
    expect(shortChoiceIn({ kind: 'keep', diff: 1320 }, 0, true)).toBeNull();
  });
  it('手数料で締めるのは 1 組ずつ（2 組以上を選んでいる間は「手数料」は効かない・「未収で残す」は効く）', () => {
    expect(shortChoiceIn({ kind: 'fee', diff: 1320 }, 1320, false)).toBeNull();
    expect(shortChoiceIn({ kind: 'keep', diff: 1320 }, 1320, false)).toBe('keep');
  });
  it('送る手数料は「手数料で締める」が効いているときの差額だけ', () => {
    expect(shortFeeToSend({ kind: 'fee', diff: 1320 }, 1320, true)).toBe(1320);
    expect(shortFeeToSend({ kind: 'keep', diff: 1320 }, 1320, true)).toBeUndefined();
    expect(shortFeeToSend({ kind: 'fee', diff: 1320 }, 1000, true)).toBeUndefined();
    expect(shortFeeToSend({ kind: 'fee', diff: 1320 }, 1320, false)).toBeUndefined();
    expect(shortFeeToSend(null, 1320, true)).toBeUndefined();
  });
});
