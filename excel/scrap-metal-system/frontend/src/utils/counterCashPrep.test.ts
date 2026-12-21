import { describe, expect, it } from 'vitest';
import { cashPrep, cashPrepAmount, hasUnfinishedRow, nextCashPrepBase, type CashPrepInput } from './counterCashPrep';
import type { SlipFormItem } from '../types';

const input = (o: Partial<CashPrepInput> = {}, live: Partial<NonNullable<CashPrepInput['live']>> = {}): CashPrepInput => ({
  live: { id: 's1', mode: 'PURCHASE', status: 'IN_PROGRESS', step: 'SIGNATURE', details: { rev: 'r1', total: 38290 }, ...live },
  sessionId: 's1', managementOnly: false, slipLocked: false, slipIncomplete: false, isSale: false,
  box: { kind: 'give', amount: 38290, plain: true }, ...o,
});

describe('先に用意できる現金', () => {
  it('署名の頁に入ったら、格と同じ額で合図を出す', () => {
    expect(cashPrepAmount(input())).toBe(38290);
    expect(cashPrep(input(), null)).toBe('ready');
  });

  it('署名が済んで明細を見ている間も続ける', () => {
    expect(cashPrep(input({}, { step: 'DETAILS', signedAt: '2026-12-21T10:00:00' }), null)).toBe('ready');
    expect(cashPrep(input({}, { step: 'DONE', status: 'COMPLETED', signedAt: '2026-12-21T10:00:00' }), null)).toBe('ready');
  });

  it.each([
    ['証件・確認の頁', input({}, { step: 'PROFILE' })],
    ['受付が無い', input({ live: null })],
    ['別の受付', input({ sessionId: 's2' })],
    ['別の客の伝票から残った受付', input({ managementOnly: true })],
    ['販売の受付', input({}, { mode: 'SALE' })],
    ['販売の伝票', input({ isSale: true })],
    ['印刷済・作廃', input({ slipLocked: true })],
    ['打ちかけの行がある', input({ slipIncomplete: true })],
    ['取消した受付', input({}, { status: 'CANCELLED', signedAt: '2026-12-21T10:00:00' })],
    ['中断中の受付', input({}, { status: 'SUSPENDED', signedAt: '2026-12-21T10:00:00' })],
    ['月結・振込（現金なし）', input({ box: { kind: 'none' } })],
    ['客から頂く', input({ box: { kind: 'collect', amount: 500 } })],
    ['¥0', input({ box: { kind: 'give', amount: 0, plain: true } })],
  ])('%s では出さない', (_, i) => {
    expect(cashPrep(i, { sessionId: 's1', amount: 1 })).toBeNull();
  });

  it('客へ送った後に額が変わったら「変わりました」。元の額に戻れば消える', () => {
    const base = nextCashPrepBase(null, input());
    expect(base).toEqual({ sessionId: 's1', amount: 38290 });
    const changed = input({ box: { kind: 'give', amount: 41000, plain: true } }, { details: { rev: 'r2', total: 41000 } });
    expect(nextCashPrepBase(base, changed)).toBe(base);
    expect(cashPrep(changed, base)).toBe('changed');
    expect(cashPrep(input(), base)).toBe('ready');
  });

  it('まだ送っていない明細は、行を足しても「変わりました」と言わない', () => {
    const typing = input({}, { details: undefined });
    expect(nextCashPrepBase(null, typing)).toBeNull();
    expect(cashPrep(input({ box: { kind: 'give', amount: 50000, plain: true } }, { details: undefined }), nextCashPrepBase(null, typing))).toBe('ready');
  });

  it('受付が替わったら前の客の額と比べない', () => {
    const next = nextCashPrepBase({ sessionId: 's0', amount: 1 }, input());
    expect(next).toEqual({ sessionId: 's1', amount: 38290 });
    expect(cashPrep(input(), { sessionId: 's0', amount: 1 })).toBe('ready');
  });

  it('打ちかけの行の見分け: 空の行と金額の揃った行は数えない', () => {
    const row = (o: Partial<SlipFormItem>) => ({ productName: '', grossWeight: '', emptyWeight: '', dustRate: '', weightDeduction: '', unitPrice: '', amount: 0, ...o }) as unknown as SlipFormItem;
    const done = row({ productName: '鉄', grossWeight: '100', unitPrice: '50', amount: '5000' as never });
    expect(hasUnfinishedRow([done, row({})])).toBe(false);
    expect(hasUnfinishedRow([done, row({ productName: '銅' })])).toBe(true);
    expect(hasUnfinishedRow([done, row({ grossWeight: '10' })])).toBe(true);
  });
});
