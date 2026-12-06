import { describe, expect, it } from 'vitest';
import type { CustomerHistorySlip } from '../types';
import { canOpenWebDetail } from './customerHistoryView';

const slip = (source: CustomerHistorySlip['source']): CustomerHistorySlip => ({
  key: `${source === 'PUBLIC' ? 'P' : 'A'}:1`, source, id: 1, slipNo: 1, transactionDate: '2026-09-01',
  slipType: 'PURCHASE', totalAmount: 0, items: [],
});

describe('canOpenWebDetail — 取引履歴の詳細で開ける伝票か', () => {
  it('現行（PUBLIC）は開ける', () => {
    expect(canOpenWebDetail(slip('PUBLIC'))).toBe(true);
  });
  it('🔴 移行前（ARCHIVE）は開けない —— id が現行と重なり、別の伝票が開いてしまう', () => {
    expect(canOpenWebDetail(slip('ARCHIVE'))).toBe(false);
  });
});
