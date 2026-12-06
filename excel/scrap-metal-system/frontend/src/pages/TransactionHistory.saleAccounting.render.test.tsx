// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { Slip } from '../types';
import { useAuthStore } from '../stores/useAuthStore';
import { useSlipSearchStore } from '../stores/useSlipSearchStore';
import { useLayoutStore } from '../stores/useLayoutStore';

const searchPaged = vi.hoisted(() => vi.fn());
vi.mock('../api/slips', () => ({ slipApi: { searchPaged, auditLogs: vi.fn().mockResolvedValue({ data: [] }) } }));
vi.mock('../api/statistics', () => ({ operatorApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) },
  statsApi: { getDashboardV2: vi.fn().mockRejectedValue(new Error('summary unavailable')) } }));
vi.mock('../api/printTasks', () => ({ printTaskApi: { countFailed: vi.fn().mockResolvedValue({ data: { count: 0 } }) } }));
vi.mock('../components/slip/SlipPhotoPanel', () => ({ default: () => null }));
vi.mock('../hooks/useBackClosesLayer', () => ({ useBackClosesLayer: vi.fn() }));
import TransactionHistory from './TransactionHistory';

const sale: Slip = {
  id: 3, slipNo: 10003, transactionDate: '2026-09-06T10:00:00+09:00', customerName: '計上確認の売却先', plateNo: '3300',
  region: '', operatorName: '担当', remarks: '', printedAt: null, ledgerConfirmedAt: null,
  totalNetWeight: 20, totalAmount: 33000, taxAmount: 3000, slipType: 'SALE', status: 'SAVED', paymentMethod: 'CASH',
  saleConfirmedAt: '2026-09-06T10:10:00+09:00', items: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: 17, operatorName: '担当' });
  useSlipSearchStore.getState().resetAll();
});
afterEach(cleanup);

describe('history keeps document state separate from sale accounting and cash receipt', () => {
  it.each([
    ['SAVED', '保存済', true], ['PRINTED', '印刷済', true], ['VOID', '取消済', false],
  ] as const)('shows %s and persisted accounting correctly in desktop and mobile list entries', async (status, label, confirmed) => {
    searchPaged.mockResolvedValue({ data: { list: [{ ...sale, status }], total: 1, totalPages: 1, page: 1, size: 20 } });
    const { container } = render(<MemoryRouter><TransactionHistory /></MemoryRouter>);
    await screen.findAllByText(sale.customerName);
    expect(screen.getAllByText(label).length).toBeGreaterThanOrEqual(2);
    const badges = container.querySelectorAll('[data-sale-record-state="confirmed"]');
    expect(badges.length).toBe(confirmed ? 2 : 0);
    for (const badge of badges) {
      expect(badge.parentElement?.textContent).toContain(label);
      expect(badge.textContent).toBe('計上済');
    }
    expect(screen.queryByText('現金済')).toBeNull();
  });

  it('does not invent accounting for a saved sale without a confirmation date', async () => {
    searchPaged.mockResolvedValue({ data: { list: [{ ...sale, saleConfirmedAt: null }], total: 1, totalPages: 1, page: 1, size: 20 } });
    const { container } = render(<MemoryRouter><TransactionHistory /></MemoryRouter>);
    await screen.findAllByText(sale.customerName);
    expect(screen.getAllByText('保存済').length).toBeGreaterThanOrEqual(2);
    expect(container.querySelector('[data-sale-record-state]')).toBeNull();
  });
});
