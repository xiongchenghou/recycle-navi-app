// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DailyCashSummary } from '../../types';
import { deriveBalanceStrip } from '../../utils/cashBalanceStrip';
import BalanceFormulaStrip from './BalanceFormulaStrip';
import { useLayoutStore } from '../../stores/useLayoutStore';

const summary: DailyCashSummary = {
  date: '2026-08-18',
  totalDeposits: 0,
  totalSlipPayments: 0,
  totalCashSlipPayments: 0,
  totalCashPayablePayments: 0,
  totalExpenses: 0,
  ledgerCount: 0,
  expectedRemaining: 0,
  cashCount: null,
};

const strip = deriveBalanceStrip(summary, false);

afterEach(() => cleanup());
beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
});

describe('BalanceFormulaStrip operational-action boundary', () => {
  it('preserves the legacy operational buttons when the new option is omitted', () => {
    expect(strip).toBeTruthy();
    render(<BalanceFormulaStrip summary={summary} strip={strip!} onGo={vi.fn()} />);

    expect(screen.getByTitle('＋補充')).toBeTruthy();
    expect(screen.getByRole('button', { name: '点鈔して基準をつくる' })).toBeTruthy();
  });

  it('keeps the accounting formula while hiding both write paths when explicitly disabled', () => {
    expect(strip).toBeTruthy();
    render(
      <BalanceFormulaStrip
        summary={summary}
        strip={strip!}
        onGo={vi.fn()}
        showOperationalCashActions={false}
      />
    );

    expect(screen.getByText('繰 越')).toBeTruthy();
    expect(screen.getByText('現金伝票')).toBeTruthy();
    expect(screen.queryByTitle('＋補充')).toBeNull();
    expect(screen.queryByRole('button', { name: /点鈔/ })).toBeNull();
  });
});
