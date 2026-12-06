import { describe, expect, it } from 'vitest';
import { isPettyExpenseDateRejected } from './pettyExpenseDate';

const err = (status: number, code?: string) => ({ response: { status, data: code ? { code } : {} } });

describe('支出が日付で断られたかの判定', () => {
  it('過去 409 と未来 422 の日付コードだけを拾う', () => {
    expect(isPettyExpenseDateRejected(err(409, 'CASH_BACKDATE_NOT_ALLOWED'))).toBe(true);
    expect(isPettyExpenseDateRejected(err(422, 'CASH_EXPENSE_DATE_FUTURE'))).toBe(true);
  });
  it('同じ 409 でも別の理由（冪等の衝突など）や、応答の無い失敗は拾わない', () => {
    expect(isPettyExpenseDateRejected(err(409, 'CASH_IDEMPOTENCY_CONFLICT'))).toBe(false);
    expect(isPettyExpenseDateRejected(err(400, 'CASH_BACKDATE_NOT_ALLOWED'))).toBe(false);
    expect(isPettyExpenseDateRejected(err(409))).toBe(false);
    expect(isPettyExpenseDateRejected(new Error('network'))).toBe(false);
    expect(isPettyExpenseDateRejected(null)).toBe(false);
  });
});
