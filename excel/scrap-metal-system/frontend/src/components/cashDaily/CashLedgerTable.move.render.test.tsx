// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../i18n/useI18n', () => ({
  useI18n: () => ({ t: (key: string, p?: Record<string, unknown>) => (p ? `${key}|${Object.values(p).join('|')}` : key) }),
}));
import CashLedgerTable, { type LedgerTableActions } from './CashLedgerTable';
import { createCashDailyMock } from '../../api/cashDailyMock';
import { cashDailySampleSeed } from '../../utils/cashDailySample';

afterEach(cleanup);

const DATE = '2026-10-07';

async function renderWith(isSettled: LedgerTableActions['isSettled']) {
  const api = createCashDailyMock(cashDailySampleSeed());
  const data = await api.getReconcile(DATE);
  const actions: LedgerTableActions = {
    add: vi.fn(), cancel: vi.fn(), changes: vi.fn(async () => []),
    moveLedger: vi.fn(async () => ({ ok: true })) as unknown as LedgerTableActions['moveLedger'],
    isSettled,
  };
  render(<MemoryRouter><CashLedgerTable data={data} difference={null} actions={actions} canAdd date={DATE} today={DATE} /></MemoryRouter>);
  fireEvent.click(screen.getByTestId('lt-move-9001'));
  fireEvent.click(screen.getByTestId('lt-move-reason-paidEarlier'));
  return actions;
}
const submit = () => screen.getByTestId('lt-move-submit') as HTMLButtonElement;

describe('別の日へ移す: 移す先が精算済みかの判定（表の部品だけ）', () => {
  it('判定が失敗したら「精算していない」扱いで押せるようにする（営業を止めない・ずっと灰色にしない）', async () => {
    await renderWith(vi.fn(() => Promise.reject(new Error('network'))));
    await waitFor(() => expect(submit().disabled).toBe(false));
    expect(screen.queryByTestId('lt-move-settled')).toBeNull();
  });

  it('判定が返るまでは押せない', async () => {
    await renderWith(vi.fn(() => new Promise<boolean>(() => undefined)));
    await new Promise(r => setTimeout(r, 30));
    expect(submit().disabled).toBe(true);
  });
});
