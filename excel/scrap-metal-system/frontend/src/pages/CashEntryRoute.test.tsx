// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigationType,
} from 'react-router-dom';
import CashEntryRoute from './CashEntryRoute';
import { useLayoutStore } from '../stores/useLayoutStore';

vi.mock('../api/cashManagement', () => ({
  cashApi: {
    getDailySummary: vi.fn(() => new Promise(() => {})),
    getDeposits: vi.fn(() => new Promise(() => {})),
    getCashCount: vi.fn(() => new Promise(() => {})),
    addDeposit: vi.fn(),
    deleteDeposit: vi.fn(),
    saveCashCount: vi.fn(),
  },
}));

function LedgerDestination() {
  const location = useLocation();
  const navigationType = useNavigationType();
  return (
    <output data-testid="ledger-destination">
      {navigationType}:{location.pathname}{location.search}
    </output>
  );
}

function renderEntry(entry: string) {
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/cash" element={<CashEntryRoute />} />
        <Route path="/ledger" element={<LedgerDestination />} />
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(cleanup);
beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
});

describe('CashEntryRoute', () => {
  it('date が無い通常入口では現金日結を表示する', async () => {
    renderEntry('/cash');

    expect(await screen.findByRole('status', { name: '現金日結を読み込み中' }))
      .toBeTruthy();
  });

  it('実在する ISO 日付だけを履歴用 /ledger へ replace する', async () => {
    renderEntry('/cash?date=2028-02-29');

    await waitFor(() => {
      expect(screen.getByTestId('ledger-destination').textContent)
        .toBe('REPLACE:/ledger?date=2028-02-29');
    });
  });

  it.each([
    '/cash?date=2026-2-03',
    '/cash?date=2026-02-30',
    '/cash?date=not-a-date',
  ])('不正な date は履歴へ送らない: %s', async (entry) => {
    renderEntry(entry);

    expect(await screen.findByRole('status', { name: '現金日結を読み込み中' }))
      .toBeTruthy();
    expect(screen.queryByTestId('ledger-destination')).toBeNull();
  });
});
