import { describe, it, expect } from 'vitest';
import {
  splitItemSummary,
  matchesLedgerFacet,
  applyLedgerFacet,
  toggleLedgerFacet,
  ledgerFacetEquals,
  ledgerFacetLabel,
  type LedgerFacet,
} from './cashLedgerFacet';
import type { CashLedgerEntry } from '../types';

function entry(overrides: Partial<CashLedgerEntry> = {}): CashLedgerEntry {
  return {
    id: 1,
    entryDate: '2026-08-18',
    slipId: 100,
    slipNo: 40000,
    customerName: '田中',
    plateNo: '1234',
    amount: 10000,
    operatorName: '塚田',
    confirmedAt: '2026-08-18T09:00:00',
    itemSummary: '銅、鉄くず',
    ...overrides,
  } as CashLedgerEntry;
}

describe('splitItemSummary', () => {
  it('「、」区切りで割る', () => {
    expect(splitItemSummary('銅、鉄くず、アルミ缶')).toEqual(['銅', '鉄くず', 'アルミ缶']);
  });

  it('重複はそのまま残す', () => {
    expect(splitItemSummary('銅、銅')).toEqual(['銅', '銅']);
  });

  it('null/undefined/空文字は空配列', () => {
    expect(splitItemSummary(null)).toEqual([]);
    expect(splitItemSummary(undefined)).toEqual([]);
    expect(splitItemSummary('')).toEqual([]);
  });
});

describe('matchesLedgerFacet', () => {
  it('customer facet は customerName の完全一致', () => {
    const e = entry({ customerName: '田中商店' });
    expect(matchesLedgerFacet(e, { kind: 'customer', value: '田中商店' })).toBe(true);
    expect(matchesLedgerFacet(e, { kind: 'customer', value: '田中' })).toBe(false);
  });

  /** ★これが token 全等にした理由そのもの */
  it('item facet は「銅」が「銅線」に誤って一致しない', () => {
    const e = entry({ itemSummary: '銅線' });
    expect(matchesLedgerFacet(e, { kind: 'item', value: '銅' })).toBe(false);
  });

  it('item facet は token 完全一致で拾う', () => {
    const e = entry({ itemSummary: '銅、鉄くず' });
    expect(matchesLedgerFacet(e, { kind: 'item', value: '銅' })).toBe(true);
    expect(matchesLedgerFacet(e, { kind: 'item', value: '鉄くず' })).toBe(true);
  });

  it('slipIds が在れば伝票IDの完全一致を優先する（文字列より正確）', () => {
    const e = entry({ slipId: 555, itemSummary: '雑品' });
    expect(matchesLedgerFacet(e, { kind: 'item', value: '銅', slipIds: [555] })).toBe(true);
    expect(matchesLedgerFacet(e, { kind: 'item', value: '銅', slipIds: [999] })).toBe(false);
  });
});

describe('applyLedgerFacet', () => {
  const entries = [entry({ id: 1, customerName: '田中' }), entry({ id: 2, customerName: '鈴木' })];

  /** ★memo の前提となる契約。壊すと呼び出し側の useMemo が毎回再計算される */
  it('facet が null なら同一参照を返す', () => {
    expect(applyLedgerFacet(entries, null)).toBe(entries);
  });

  it('facet が在れば一致する行だけを返す', () => {
    const result = applyLedgerFacet(entries, { kind: 'customer', value: '田中' });
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe(1);
  });

  it('一致する行が無ければ空配列（0行になっても構わない）', () => {
    expect(applyLedgerFacet(entries, { kind: 'customer', value: '存在しない' })).toEqual([]);
  });
});

describe('toggleLedgerFacet', () => {
  it('同じ facet をもう一度渡すと解除', () => {
    const f: LedgerFacet = { kind: 'customer', value: '田中' };
    expect(toggleLedgerFacet(f, f)).toBeNull();
    expect(toggleLedgerFacet({ kind: 'customer', value: '田中' }, { kind: 'customer', value: '田中' })).toBeNull();
  });

  it('別の facet を渡すと差し替え', () => {
    const cur: LedgerFacet = { kind: 'customer', value: '田中' };
    const next: LedgerFacet = { kind: 'customer', value: '鈴木' };
    expect(toggleLedgerFacet(cur, next)).toEqual(next);
  });

  it('null から始めても新しい facet が立つ', () => {
    const next: LedgerFacet = { kind: 'item', value: '銅' };
    expect(toggleLedgerFacet(null, next)).toEqual(next);
  });
});

describe('ledgerFacetEquals', () => {
  it('null 同士は等しい', () => {
    expect(ledgerFacetEquals(null, null)).toBe(true);
  });

  it('片方だけ null なら等しくない', () => {
    expect(ledgerFacetEquals(null, { kind: 'customer', value: '田中' })).toBe(false);
    expect(ledgerFacetEquals({ kind: 'customer', value: '田中' }, null)).toBe(false);
  });

  it('kind も value も同じなら等しい', () => {
    expect(ledgerFacetEquals({ kind: 'item', value: '銅' }, { kind: 'item', value: '銅' })).toBe(true);
  });

  it('kind が違えば等しくない（同じ文字列でも顧客名と品目は別物）', () => {
    expect(ledgerFacetEquals({ kind: 'customer', value: '銅' }, { kind: 'item', value: '銅' })).toBe(false);
  });
});

describe('ledgerFacetLabel', () => {
  it('customer は「顧客: 」を付ける', () => {
    expect(ledgerFacetLabel({ kind: 'customer', value: '田中' })).toBe('顧客: 田中');
  });

  it('item は「品目: 」を付ける', () => {
    expect(ledgerFacetLabel({ kind: 'item', value: '銅' })).toBe('品目: 銅');
  });
});
