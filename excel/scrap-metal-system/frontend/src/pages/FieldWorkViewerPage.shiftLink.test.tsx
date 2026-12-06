// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import FieldWorkViewerPage from './FieldWorkViewerPage';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { shiftsFixture } from '../utils/fieldSharedWorkSnapshot.fixtures';
import type { FieldSharedWorkApi } from '../api/fieldSharedWork';
import type { FieldShiftApi } from '../api/fieldShifts';

const SHIFT_ID = '11111111-1111-4111-8111-111111111111';

beforeEach(() => {
  sessionStorage.clear();
  useAuthStore.setState({ token: 'synthetic', operatorId: 7, role: 'OPERATOR' });
  useLayoutStore.setState({ locale: 'ja-JP' });
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
});
afterEach(cleanup);

describe('観察ページ ↔ 外場シフトパネルの連動', () => {
  it('パネルでシフトを開いたら、観察ページ側のシフト一覧も読み直す（onChanged → refreshShifts）', async () => {
    const shifts = vi.fn(async () => shiftsFixture() as never);
    const api: FieldSharedWorkApi = { shifts, context: vi.fn() as never, list: vi.fn() as never, snapshot: vi.fn() as never };
    const shiftApi: FieldShiftApi = {
      list: vi.fn(async () => []),
      open: vi.fn(async (mode) => ({ shiftId: SHIFT_ID, mode, code: '482913' })),
      close: vi.fn(async () => {}),
    };
    render(<MemoryRouter><FieldWorkViewerPage api={api} shiftApi={shiftApi} loadProducts={async () => []} /></MemoryRouter>);
    await waitFor(() => expect(shifts).toHaveBeenCalled());
    const before = shifts.mock.calls.length;
    const row = document.querySelector<HTMLElement>('[data-field-shift-mode="LIVE"]')!;
    await waitFor(() => within(row).getByRole('button', { name: /開く/ }));
    fireEvent.click(within(row).getByRole('button', { name: /開く/ }));
    await waitFor(() => expect(document.querySelector('[data-field-shift-code]')?.textContent).toContain('482913'));
    await waitFor(() => expect(shifts.mock.calls.length).toBeGreaterThan(before));
  });
});
