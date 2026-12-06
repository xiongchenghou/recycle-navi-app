// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ state: vi.fn(), setPickTimeout: vi.fn(), photo: vi.fn() }));
vi.mock('../api/counterPerks', async (original) => ({
  ...await original<object>(),
  perkAdminApi: { state: api.state, setPickTimeout: api.setPickTimeout, photo: api.photo },
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { MemoryRouter } from 'react-router-dom';
import CounterPerksPage from './CounterPerksPage';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { pickSelectMenu, selectMenuValues } from '../components/ui/selectMenuTesting';

/** V226・大王 2026-11-23 問答卡「下拉选秒数（推荐）」: 盆で待つ秒数を管理頁「特典」の下拉で選ぶ */
const STATE = { perks: [], categories: [], openVideo: 'K', trayMax: 6, specialMinYen: 100_000, pickTimeoutSec: 10, pickTimeoutChoices: [10, 15, 20, 30, 45, 60] };

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  api.state.mockResolvedValue(STATE);
  api.setPickTimeout.mockImplementation(async (sec: number) => ({ sec }));
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('盆で待つ秒数の下拉', () => {
  it('🔴 管理者: 今の秒数を出し、選ぶとその秒数で保存して表示も変わる', async () => {
    useAuthStore.setState({ role: 'ADMIN' } as never);
    render(<MemoryRouter><CounterPerksPage /></MemoryRouter>);
    const trigger = await screen.findByTestId('perk-admin-pick-timeout-select');
    expect(trigger.textContent).toContain('10 秒');
    expect(selectMenuValues(trigger)).toEqual(['10', '15', '20', '30', '45', '60']);
    await act(async () => { pickSelectMenu(trigger, 30); });
    await waitFor(() => expect(api.setPickTimeout).toHaveBeenCalledWith(30));
    await waitFor(() => expect(screen.getByTestId('perk-admin-pick-timeout-select').textContent).toContain('30 秒'));
  });

  it('操作員: 秒数を見るだけ（下拉は出さない）', async () => {
    useAuthStore.setState({ role: 'OPERATOR' } as never);
    api.state.mockResolvedValue({ ...STATE, pickTimeoutSec: 20 });
    render(<MemoryRouter><CounterPerksPage /></MemoryRouter>);
    expect((await screen.findByTestId('perk-admin-pick-timeout-value')).textContent).toContain('20 秒');
    expect(screen.queryByTestId('perk-admin-pick-timeout-select')).toBeNull();
  });
});
