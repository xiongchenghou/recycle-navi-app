import { describe, it, expect } from 'vitest';
import { selectPendingSlips, pendingSlipHref } from './cashLedgerPending';
import type { Slip } from '../types';

function slip(overrides: Partial<Slip> = {}): Slip {
  return {
    id: 1,
    slipNo: 40000,
    transactionDate: '2026-08-17',
    customerName: '田中',
    plateNo: '1234',
    region: '',
    operatorName: '塚田',
    remarks: '',
    totalNetWeight: 100,
    totalAmount: 50000,
    taxAmount: 0,
    status: 'PRINTED',
    slipType: 'PURCHASE',
    printedAt: '2026-08-17T09:00:00',
    ledgerConfirmedAt: null,
    version: 1,
    ...overrides,
  } as Slip;
}

const NOW = new Date('2026-08-18T09:00:00');

describe('selectPendingSlips', () => {
  it('24時間ちょうどは含まない（超過のみ）', () => {
    const rows = selectPendingSlips([slip({ printedAt: '2026-08-17T09:00:00' })], NOW);
    expect(rows).toHaveLength(0);
  });

  it('24時間+1分は含む', () => {
    const rows = selectPendingSlips([slip({ printedAt: '2026-08-17T08:59:00' })], NOW);
    expect(rows).toHaveLength(1);
  });

  it('status が PRINTED 以外（LEDGER_CONFIRMED/VOID/SAVED）は含まない', () => {
    const rows = selectPendingSlips(
      [
        slip({ id: 1, printedAt: '2026-08-01T00:00:00', status: 'LEDGER_CONFIRMED' }),
        slip({ id: 2, printedAt: '2026-08-01T00:00:00', status: 'VOID' }),
        slip({ id: 3, printedAt: '2026-08-01T00:00:00', status: 'SAVED' }),
      ],
      NOW
    );
    expect(rows).toHaveLength(0);
  });

  it('slipType が SALE は含まない（出納帳は買いのみ）', () => {
    const rows = selectPendingSlips(
      [slip({ printedAt: '2026-08-01T00:00:00', slipType: 'SALE' })],
      NOW
    );
    expect(rows).toHaveLength(0);
  });

  it('printedAt が無ければ含まない（印刷していない = そもそも対象外）', () => {
    const rows = selectPendingSlips([slip({ printedAt: null })], NOW);
    expect(rows).toHaveLength(0);
  });

  it('経過時間が長い順（緊急度順）に並ぶ', () => {
    const rows = selectPendingSlips(
      [
        slip({ id: 1, slipNo: 1, printedAt: '2026-08-16T09:00:00' }), // 48h
        slip({ id: 2, slipNo: 2, printedAt: '2026-08-17T00:00:00' }), // 33h
      ],
      NOW
    );
    expect(rows.map((r) => r.slipNo)).toEqual([1, 2]);
  });

  it('閾値を上書きできる', () => {
    const rows = selectPendingSlips([slip({ printedAt: '2026-08-18T07:00:00' })], NOW, 1); // 2h経過
    expect(rows).toHaveLength(1);
  });

  it('該当なしなら空配列', () => {
    expect(selectPendingSlips([], NOW)).toEqual([]);
  });
});

describe('pendingSlipHref', () => {
  it('伝票Noで取引履歴へのリンクを作る', () => {
    expect(pendingSlipHref({ slipNo: 40123 })).toBe('/history?q=40123');
  });
});
