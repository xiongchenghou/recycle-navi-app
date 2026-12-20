// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ state: vi.fn(), photo: vi.fn() }));
vi.mock('../api/counterPerks', async (original) => ({
  ...await original<object>(),
  perkAdminApi: { state: api.state, photo: api.photo },
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { MemoryRouter } from 'react-router-dom';
import CounterPerksPage from './CounterPerksPage';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';

/** 新版のときは「開場の動画」欄に新版の固定の 1 本を重ね、旧版の 4 択は隠して押せない（格子は残して高さを保つ・裁定 111） */
const STATE = { perks: [], categories: [], openVideo: 'K', trayMax: 6, specialMinYen: 100_000, pickTimeoutSec: 10, pickTimeoutChoices: [10, 15] };

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN' } as never);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('開場の動画欄と表示の版', () => {
  it('🔴 新版: perk-new-1 の絵を重ね、4 択は残したまま隠して押せない', async () => {
    api.state.mockResolvedValue({ ...STATE, displayMode: 'NEW' });
    render(<MemoryRouter><CounterPerksPage /></MemoryRouter>);
    const fixed = await screen.findByTestId('perk-admin-video-new-fixed');
    expect(fixed.querySelector('img')?.getAttribute('src')).toBe('/perk/perk-new-1.jpg');
    const choices = screen.getByTestId('perk-admin-video-choices');
    expect(choices.className).toContain('invisible');
    const buttons = screen.getAllByTestId('perk-admin-video', { hidden: true }) as HTMLButtonElement[];
    expect(buttons).toHaveLength(4);
    expect(buttons.every((b) => b.disabled)).toBe(true);
  });

  it('旧版: 今まで通り 4 択から選べ、重ねる層は出ない', async () => {
    api.state.mockResolvedValue({ ...STATE, displayMode: 'CLASSIC' });
    render(<MemoryRouter><CounterPerksPage /></MemoryRouter>);
    const choices = await screen.findByTestId('perk-admin-video-choices');
    expect(choices.className).not.toContain('invisible');
    expect(screen.queryByTestId('perk-admin-video-new-fixed')).toBeNull();
    const buttons = screen.getAllByTestId('perk-admin-video') as HTMLButtonElement[];
    expect(buttons.some((b) => b.disabled)).toBe(false);
  });
});
