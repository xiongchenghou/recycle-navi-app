import { describe, expect, it } from 'vitest';
import type { Slip } from '../types';
import { printConfirmTarget } from './printConfirmTarget';

const slip = (id: number, totalAmount: number, slipType: Slip['slipType'] = 'PURCHASE') =>
  ({ id, totalAmount, slipType, status: 'SAVED' }) as Slip;

describe('printConfirmTarget: 印刷確認が見る伝票', () => {
  it('一覧に居れば一覧の方（控えより新しい）', () => {
    expect(printConfirmTarget([slip(7, 60000)], 7, slip(7, 1000))?.totalAmount).toBe(60000);
  });
  it('区分訂正で一覧から外れても、印刷を始めた時点の控えで金額・区分を失わない', () => {
    const got = printConfirmTarget([slip(1, 10)], 7, slip(7, 52240));
    expect(got?.totalAmount).toBe(52240);
    expect(got?.slipType).toBe('PURCHASE');
  });
  it('控えが別の伝票なら使わない・印刷中でなければ何も無い', () => {
    expect(printConfirmTarget([], 7, slip(8, 52240))).toBeUndefined();
    expect(printConfirmTarget([slip(7, 1)], null, slip(7, 1))).toBeUndefined();
  });
});
