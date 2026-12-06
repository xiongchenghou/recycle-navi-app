// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../i18n/useI18n', () => ({
  useI18n: () => ({ t: (key: string, p?: Record<string, unknown>) => (p ? `${key}|${Object.values(p).join('|')}` : key) }),
}));
import CashSpentTable from './CashSpentTable';
import type { CashSpentRow } from '../../types/cashDaily';

afterEach(cleanup);
const row = (o: Partial<CashSpentRow> & { ledgerId: number; ledgerAmount: number; stampDeduction: number }): CashSpentRow => ({
  slipId: o.ledgerId, slipNo: 100000 + o.ledgerId, time: '10:00', customerName: '客', itemsSummary: '鉄', operatorName: '田中',
  paymentMethod: 'CASH', amount: o.ledgerAmount - o.stampDeduction, ...o });

describe('③ 印紙の式と疑似同一取引の印', () => {
  it('式「伝票合計 − 印紙 N 回 × 単価 ＝ 実付額」は行の値から作る（束の続きは 0 回）', () => {
    const rows = [row({ ledgerId: 1, ledgerAmount: 40000, stampDeduction: 200 }), row({ ledgerId: 2, ledgerAmount: 40000, stampDeduction: 0 })];
    render(<CashSpentTable rows={rows} total={79800} stampDeductionTotal={200} />);
    const f = screen.getByTestId('spent-formula').textContent!;
    expect(f).toContain('¥80,000');
    expect(f).toContain('cashDaily.b3.formulaTimes|1|¥200');
    expect(screen.getByTestId('spent-formula-net').textContent).toBe('¥79,800');
  });
  it('印紙 0 回の日でも式は出る（0 回 × ¥200）', () => {
    render(<CashSpentTable rows={[row({ ledgerId: 3, ledgerAmount: 30000, stampDeduction: 0 })]} total={30000} stampDeductionTotal={0} />);
    expect(screen.getByTestId('spent-formula').textContent).toContain('cashDaily.b3.formulaTimes|0|¥200');
  });
  it('疑似同一取引の印は付いた行にだけ出て、金額・印紙は表示のままで動かない', () => {
    const rows = [
      row({ ledgerId: 4, ledgerAmount: 30000, stampDeduction: 0, suspectedSameTransaction: { bundles: 2, total: 60000 } }),
      row({ ledgerId: 5, ledgerAmount: 12000, stampDeduction: 0 }),
    ];
    render(<CashSpentTable rows={rows} total={42000} stampDeductionTotal={0} />);
    expect(screen.getByTestId('spent-suspect-4').textContent).toContain('cashDaily.b3.suspect|2|¥60,000');
    expect(screen.queryByTestId('spent-suspect-5')).toBeNull();
    expect(screen.getByTestId('spent-paid-4').textContent).toBe('¥30,000');
  });
});
