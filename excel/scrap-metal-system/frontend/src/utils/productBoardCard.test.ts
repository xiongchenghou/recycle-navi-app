import { describe, expect, it } from 'vitest';
import type { PriceHistory, Product } from '../types';
import { cardCommit, cardDraftPending, cardSubLine, pendingDraftLines, weekBuyDeltas, weekPeriod } from './productBoardCard';

let seq = 0;
const row = (productId: number, createdAt: string, oldPrice: number, newPrice: number, extra: Partial<PriceHistory> = {}): PriceHistory => ({
  id: ++seq, productId, productName: `p${productId}`, oldPrice, newPrice, changeType: 'MANUAL', createdAt, ...extra,
});

describe('cardCommit（カードの Enter）', () => {
  it('同じ値は送らない・読めない値は止める・全角も読む', () => {
    expect(cardCommit(1240, '1240')).toEqual({ kind: 'same' });
    expect(cardCommit(1240, '１２５０')).toEqual({ kind: 'save', value: 1250 });
    expect(cardCommit(1240, '')).toEqual({ kind: 'invalid' });
    expect(cardCommit(1240, 'abc')).toEqual({ kind: 'invalid' });
  });
  it('±30% を超える・桁が変わるときは先に確かめる（裁定 114 と同じ線）', () => {
    expect(cardCommit(1240, '124')).toEqual({ kind: 'confirm', value: 124 });
    expect(cardCommit(1240, '1700')).toEqual({ kind: 'confirm', value: 1700 });
    expect(cardCommit(1240, '1600')).toEqual({ kind: 'save', value: 1600 });
  });
});

describe('cardDraftPending（青く残す打ちかけ）', () => {
  it('読める・今と違う値だけ', () => {
    expect(cardDraftPending(100, undefined)).toBe(false);
    expect(cardDraftPending(100, '100')).toBe(false);
    expect(cardDraftPending(100, 'x')).toBe(false);
    expect(cardDraftPending(100, '105')).toBe(true);
  });
});

describe('cardSubLine（下の 1 行）', () => {
  it('この画面で直して値が違えば「前」、戻したら 7 天、7 天も動かなければ空', () => {
    expect(cardSubLine(1250, 1240, -50)).toEqual({ kind: 'prev', was: 1240, diff: 10 });
    expect(cardSubLine(1240, 1240, -50)).toEqual({ kind: 'week', diff: -50 });
    expect(cardSubLine(1240, undefined, undefined)).toEqual({ kind: 'none' });
    expect(cardSubLine(1240, undefined, 0)).toEqual({ kind: 'none' });
  });
});

describe('weekBuyDeltas（7 天の動き）', () => {
  it('今日を含む 7 日で、期初→期末の差。取り消しの一対・期間外は数えない', () => {
    expect(weekPeriod('2026-11-20')).toEqual({ from: '2026-11-14', to: '2026-11-20' });
    const m = weekBuyDeltas([
      row(1, '2026-11-13T10:00:00', 1000, 1100), // 期間外
      row(1, '2026-11-15T10:00:00', 1100, 1150),
      row(1, '2026-11-19T10:00:00', 1150, 1120),
      row(2, '2026-11-18T10:00:00', 500, 520, { changeSource: 'BOARD' }),
      row(2, '2026-11-18T10:00:05', 520, 500, { changeSource: 'UNDO' }),
    ], '2026-11-20');
    expect(m.get(1)).toBe(20);
    expect(m.has(2)).toBe(false);
  });
});

describe('pendingDraftLines（未保存の一覧）', () => {
  it('今と違う読める値だけ・消えた商品は入れない', () => {
    const byId = new Map<number, Product>([
      [1, { id: 1, name: '砲金', unitPrice: 1240 } as Product],
      [2, { id: 2, name: '真鍮', unitPrice: 900 } as Product],
    ]);
    const drafts = new Map([[1, '1250'], [2, '900'], [3, '10']]);
    expect(pendingDraftLines(drafts, byId, n => n.toLocaleString('ja-JP'))).toEqual({ ids: [1], lines: ['砲金 1,240 → 1,250'] });
  });
});
