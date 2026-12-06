import { describe, it, expect } from 'vitest';
import { gapBreakdownParts, quickRange, toQueryParams, type LedgerCriteria } from './legalLedgerCriteria';

/** 空の条件。個別の試験で必要な項だけ上書きする */
const EMPTY: LedgerCriteria = {
  from: '', to: '', slipNo: '', name: '', plateNo: '', amountMin: '', amountMax: '',
};

describe('quickRange — 刷る期間の当たり', () => {
  it('今月は 1 日から「今日」まで（月末までにしない）', () => {
    // 紙の頁頭には抽出条件がそのまま刷られる。9/18 に刷った紙が
    // 「〜2026-09-30」と名乗ると、まだ来ていない日まで調べた物に見える。
    expect(quickRange('thisMonth', new Date(2026, 8, 18))).toEqual({
      from: '2026-09-01', to: '2026-09-18',
    });
  });

  it('先月は 1 日から「先月の末日」まで', () => {
    expect(quickRange('lastMonth', new Date(2026, 8, 18))).toEqual({
      from: '2026-08-01', to: '2026-08-31',
    });
  });

  it('年をまたぐ先月は前年の 12 月', () => {
    expect(quickRange('lastMonth', new Date(2026, 0, 5))).toEqual({
      from: '2025-12-01', to: '2025-12-31',
    });
  });

  it('うるう年の 2 月末を 28 日にしない', () => {
    expect(quickRange('lastMonth', new Date(2024, 2, 10))).toEqual({
      from: '2024-02-01', to: '2024-02-29',
    });
  });

  it('今年は 1/1 から今日まで', () => {
    expect(quickRange('thisYear', new Date(2026, 8, 18))).toEqual({
      from: '2026-01-01', to: '2026-09-18',
    });
  });

  it('すべては期間を指定しない（空 = 後端が「すべて」と解する）', () => {
    expect(quickRange('all', new Date(2026, 8, 18))).toEqual({ from: '', to: '' });
  });

  /**
   * 🔴 日付は<b>手元の暦</b>で組む。`toISOString()` は UTC へ寄せるので、
   * JST の 00:30 に押すと前日になり、月初なら<b>前の月</b>の紙が出る。
   * この repo が何度も踏んでいる形（DB の now() が UTC、CI が UTC…）の画面版。
   */
  it('日付の境目で前日へずれない（UTC へ寄せない）', () => {
    expect(quickRange('thisMonth', new Date(2026, 8, 1, 0, 30))).toEqual({
      from: '2026-09-01', to: '2026-09-01',
    });
  });
});

describe('toQueryParams — 後端へ渡す形', () => {
  it('空欄は送らない（送ると後端が「指定あり」と解して 0 件になる）', () => {
    expect(toQueryParams(EMPTY)).toEqual({});
  });

  it('入っている項だけ送る', () => {
    expect(toQueryParams({ ...EMPTY, from: '2026-09-01', to: '2026-09-18' }))
      .toEqual({ from: '2026-09-01', to: '2026-09-18' });
  });

  it('前後の空白は落とす', () => {
    expect(toQueryParams({ ...EMPTY, name: '  山田  ', plateNo: ' 8888 ' }))
      .toEqual({ name: '山田', plateNo: '8888' });
  });

  it('空白だけの欄は「指定なし」と同じ', () => {
    expect(toQueryParams({ ...EMPTY, name: '   ' })).toEqual({});
  });

  it('金額 0 は「指定なし」ではない（0 円以上で絞ることに意味がある）', () => {
    expect(toQueryParams({ ...EMPTY, amountMin: '0' })).toEqual({ amountMin: '0' });
  });

  it('数でない物は送らない（後端の 400 を画面で作らない）', () => {
    expect(toQueryParams({ ...EMPTY, slipNo: 'あ', amountMax: '-' })).toEqual({});
  });

  it('伝票番号と金額は数として送る', () => {
    expect(toQueryParams({ ...EMPTY, slipNo: '90001', amountMin: '1000', amountMax: '50000' }))
      .toEqual({ slipNo: '90001', amountMin: '1000', amountMax: '50000' });
  });
});

describe('裁定 92: 要補完だけ', () => {
  const base = { from: '', to: '', slipNo: '', name: '', plateNo: '', amountMin: '', amountMax: '' };
  it('印を付けたときだけ送る（既定は送らない）', () => {
    expect(toQueryParams({ ...base, needsCompletion: true })).toEqual({ needsCompletion: 'true' });
    expect(toQueryParams({ ...base, needsCompletion: false })).toEqual({});
    expect(toQueryParams(base)).toEqual({});
  });
});

describe('欠けの内訳', () => {
  it('0 件の区分は出さず、順は固定・件数はそのまま', () => {
    expect(gapBreakdownParts({ purchase: 3, sale: 0, saved: 2, voided: 1072, deleted: 0 })).toEqual([
      { key: 'purchase', n: 3 }, { key: 'saved', n: 2 }, { key: 'voided', n: 1072 },
    ]);
  });
  it('旧後端（内訳なし）は何も出さない', () => {
    expect(gapBreakdownParts(undefined)).toEqual([]);
  });
});
