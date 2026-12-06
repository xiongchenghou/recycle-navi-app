import { describe, expect, it } from 'vitest';
import { gapKey } from './profileGapKey';

describe('待办の行の鍵', () => {
  it('同じ会社の司機 2 人・同じ面でも別の行', () => {
    expect(gapKey({ customerId: 7, contactId: 1, side: 'FRONT' }))
      .not.toBe(gapKey({ customerId: 7, contactId: 2, side: 'FRONT' }));
  });
  it('会社そのものの写しと司機の写しも別の行', () => {
    expect(gapKey({ customerId: 7, side: 'FRONT' })).not.toBe(gapKey({ customerId: 7, contactId: 1, side: 'FRONT' }));
  });
  it('同じ人の表と裏は別の行（失敗の一覧は面ごと）', () => {
    expect(gapKey({ customerId: 7, side: 'FRONT' })).not.toBe(gapKey({ customerId: 7, side: 'BACK' }));
  });
});
