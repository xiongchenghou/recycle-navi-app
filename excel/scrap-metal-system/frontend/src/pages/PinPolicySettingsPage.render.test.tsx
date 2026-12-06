// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

const getPinPolicy = vi.fn();
const getPinStatus = vi.fn();
const savePinPolicy = vi.fn();
const resetOthersPin = vi.fn();

vi.mock('../api/auth', () => ({
  authApi: {
    getPinPolicy: (...args: unknown[]) => getPinPolicy(...args),
    getPinStatus: (...args: unknown[]) => getPinStatus(...args),
    savePinPolicy: (...args: unknown[]) => savePinPolicy(...args),
    pausePinPolicy: vi.fn(),
    resumePinPolicy: vi.fn(),
    resetOthersPin: (...args: unknown[]) => resetOthersPin(...args),
  },
}));

import PinPolicySettingsPage from './PinPolicySettingsPage';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { usePinPolicyStore } from '../stores/usePinPolicyStore';

const policy = {
  protectedPaths: ['/customers', '/settings/pin-policy'],
  idleLockSeconds: 180,
  pinMaxAgeDays: 10,
  pausedUntil: null,
  pausedBy: null,
};

async function renderPage(locale: 'ja-JP' | 'zh-CN' | 'en-US') {
  useLayoutStore.setState({ locale });
  await act(async () => {
    render(
      <MemoryRouter initialEntries={['/settings/pin-policy']}>
        <PinPolicySettingsPage />
      </MemoryRouter>
    );
  });
  await waitFor(() => expect(getPinStatus).toHaveBeenCalled());
}

beforeEach(() => {
  getPinPolicy.mockResolvedValue({ data: policy });
  getPinStatus.mockResolvedValue({ data: [] });
  savePinPolicy.mockResolvedValue({ data: policy });
  useAuthStore.setState({ canResetOthersPin: false });
  usePinPolicyStore.setState({ policy, loaded: true, loading: false });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('PinPolicySettingsPage — UI language and policy ownership', () => {
  it.each([
    ['ja-JP', 'PIN の方針', '伝票入力', '方針を保存する', '戻る'],
    ['zh-CN', 'PIN 策略', '开单录入', '保存策略', '返回'],
    ['en-US', 'PIN Policy', 'New Slip', 'Save policy', 'Back'],
  ] as const)('renders %s labels from the shared navigation source', async (locale, title, slip, save, back) => {
    await renderPage(locale);

    expect(screen.getByRole('heading', { name: title })).toBeTruthy();
    expect(screen.getByText(slip)).toBeTruthy();
    expect(screen.getByRole('button', { name: save })).toBeTruthy();
    expect(screen.getByRole('button', { name: back })).toBeTruthy();
  });

  it('changes only the selected path and always sends the locked policy page', async () => {
    await renderPage('zh-CN');

    fireEvent.click(screen.getByRole('checkbox', { name: '开单录入' }));
    fireEvent.click(screen.getByRole('button', { name: '保存策略' }));

    await waitFor(() => expect(savePinPolicy).toHaveBeenCalledTimes(1));
    expect(savePinPolicy).toHaveBeenCalledWith({
      protectedPaths: ['/customers', '/new-slip', '/settings/pin-policy'],
      idleLockSeconds: 180,
      pinMaxAgeDays: 10,
    });
  });
});

describe('他の人の PIN を消すのは確認してから', () => {
  const rows = [
    { operatorId: 21, loginCode: 'a', name: '佐藤', role: 'OPERATOR', active: true, hasPin: true, pinSetAt: '2026-11-01T09:00:00', pinExpired: false },
    { operatorId: 22, loginCode: 'b', name: '田中', role: 'OPERATOR', active: true, hasPin: true, pinSetAt: '2026-11-01T09:00:00', pinExpired: false },
  ];
  async function pressClearOfFirstRow() {
    useAuthStore.setState({ canResetOthersPin: true });
    getPinStatus.mockResolvedValue({ data: rows });
    resetOthersPin.mockResolvedValue({ data: null });
    await renderPage('ja-JP');
    const row = (await screen.findByText('佐藤')).closest('tr')!;
    await act(async () => { fireEvent.click(within(row).getAllByRole('button').at(-1)!); });
    return screen.findByRole('dialog', { name: '佐藤 さんの PIN を消します' });
  }

  it('押しただけでは消さず、やめれば何も送らない', async () => {
    const dialog = await pressClearOfFirstRow();
    expect(resetOthersPin).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'やめる' })); });
    expect(resetOthersPin).not.toHaveBeenCalled();
  });

  it('確認すると押した人の PIN だけ消す', async () => {
    const dialog = await pressClearOfFirstRow();
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'PIN を消す' })); });
    expect(resetOthersPin).toHaveBeenCalledTimes(1);
    expect(resetOthersPin).toHaveBeenCalledWith(21);
  });
});
