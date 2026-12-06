// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import * as api from '../api/counterScreen';
import CounterScreenQuotaBanner from './CounterScreenQuotaBanner';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';

const GB = 1024 ** 3;
const status = (p: Partial<api.ScreenStatus>): api.ScreenStatus => ({
  state: 'RECORDING', enabled: true, usedBytes: 0, quotaBytes: 2 * GB, percent: 0, warn: false, retentionHours: 48, ...p,
});

beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function show(role: string, s: api.ScreenStatus) {
  useAuthStore.setState({ role });
  const spy = vi.spyOn(api, 'fetchScreenStatus').mockResolvedValue(s);
  render(<MemoryRouter><CounterScreenQuotaBanner /></MemoryRouter>);
  return spy;
}

describe('OCR 録画の容量の横幅', () => {
  it('操作員にも 90% で出る。削除ボタンは管理者だけ', async () => {
    show('OPERATOR', status({ percent: 91, warn: true }));
    expect(await screen.findByTestId('counter-screen-banner-warn')).toBeTruthy();
    expect(screen.queryByTestId('counter-screen-purge')).toBeNull();
  });
  it('管理者には削除ボタンが付く・上限では赤', async () => {
    show('ADMIN', status({ state: 'FULL', percent: 100, warn: true }));
    expect(await screen.findByTestId('counter-screen-banner-full')).toBeTruthy();
    expect(screen.getByTestId('counter-screen-purge')).toBeTruthy();
  });
  it('管理者が止めているときは出さない', async () => {
    const spy = show('ADMIN', status({ state: 'DISABLED', enabled: false, percent: 100, warn: true }));
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(screen.queryByTestId('counter-screen-banner-full')).toBeNull();
    expect(screen.queryByTestId('counter-screen-banner-warn')).toBeNull();
  });
  it('操作員・管理者以外は問い合わせもしない', () => {
    const spy = show('VIEWER', status({ percent: 95, warn: true }));
    expect(spy).not.toHaveBeenCalled();
  });
});
