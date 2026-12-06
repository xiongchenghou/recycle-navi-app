// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AxiosError, type AxiosResponse } from 'axios';
import DeviceGate from './DeviceGate';
import { lookupApi } from '../api/lookup';
import { setLocale } from '../i18n/useI18n';

vi.mock('../api/lookup', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/lookup')>();
  return { ...actual, lookupApi: { ...actual.lookupApi, session: vi.fn(), activate: vi.fn() } };
});

function httpError(status: number, data: unknown): AxiosError {
  return new AxiosError('x', 'ERR_BAD_REQUEST', undefined, undefined, { status, data } as AxiosResponse);
}

beforeEach(() => setLocale('ja-JP'));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

/**
 * 端末の門。開いた直後に /session を 1 回だけ叩き、
 *   200 → 中身（しらべる画面）／ 401 → 登録コードの画面 ／ それ以外 → 理由を書いて再試行。
 * 登録に成功したら、その場で中身へ（再読み込みを要求しない）。
 */
describe('DeviceGate', () => {
  it('登録済みの端末（session 200）は中身がそのまま出る。確認中は読み込みの文言', async () => {
    let resolve!: (v: unknown) => void;
    vi.mocked(lookupApi.session).mockReturnValue(new Promise((r) => { resolve = r; }) as never);
    render(<DeviceGate><div>SEARCH VIEW</div></DeviceGate>);

    expect(screen.getByText('端末を確認しています…')).toBeTruthy();
    expect(screen.queryByText('SEARCH VIEW')).toBeNull();
    resolve({ data: { deviceId: 7, deviceLabel: '事務所のパソコン', ntaConfigured: true } });
    expect(await screen.findByText('SEARCH VIEW')).toBeTruthy();
    expect(lookupApi.session).toHaveBeenCalledTimes(1);
  });

  it('未登録（401）→ 登録コードの画面。コードを入れて登録すると中身へ', async () => {
    vi.mocked(lookupApi.session).mockRejectedValue(httpError(401, { error: 'この端末は登録されていません' }));
    vi.mocked(lookupApi.activate).mockResolvedValue({ data: { deviceId: 7, deviceLabel: '事務所のパソコン' } } as never);
    render(<DeviceGate><div>SEARCH VIEW</div></DeviceGate>);

    expect(await screen.findByText('このパソコンを登録します')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('登録コード'), { target: { value: 'kaisha-abcd-efgh' } });
    fireEvent.click(screen.getByRole('button', { name: '登録する' }));

    await waitFor(() => expect(lookupApi.activate).toHaveBeenCalledWith('kaisha-abcd-efgh'));
    expect(await screen.findByText('SEARCH VIEW')).toBeTruthy();
    expect(screen.getByText(/登録できました/)).toBeTruthy();
  });

  it('コードが違う（401）→ 固定の日本語で断り、入力欄は残る。空のまま押しても API を呼ばない', async () => {
    vi.mocked(lookupApi.session).mockRejectedValue(httpError(401, {}));
    vi.mocked(lookupApi.activate).mockRejectedValue(httpError(401, { error: 'LOOKUP_CODE_INVALID', message: '違う' }));
    render(<DeviceGate><div>SEARCH VIEW</div></DeviceGate>);
    await screen.findByText('このパソコンを登録します');

    fireEvent.click(screen.getByRole('button', { name: '登録する' }));
    expect(lookupApi.activate).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('登録コード'), { target: { value: 'KAISHA-ZZZZ-ZZZZ' } });
    fireEvent.click(screen.getByRole('button', { name: '登録する' }));
    expect(await screen.findByText(/登録コードが違うか、期限切れです/)).toBeTruthy();
    expect(screen.getByLabelText('登録コード')).toBeTruthy();
    expect(screen.queryByText('SEARCH VIEW')).toBeNull();
  });

  it('通路が閉じている（503 LOOKUP_DISABLED）→ 「今つかえません」。登録画面ではない', async () => {
    vi.mocked(lookupApi.session).mockRejectedValue(httpError(503, { error: 'LOOKUP_DISABLED' }));
    render(<DeviceGate><div>SEARCH VIEW</div></DeviceGate>);
    expect(await screen.findByText(/今つかえません/)).toBeTruthy();
    expect(screen.queryByLabelText('登録コード')).toBeNull();
  });

  it('通信できない（ネットワーク）→ 汎用の案内と「もう一度」。押すと session をもう 1 回', async () => {
    vi.mocked(lookupApi.session)
      .mockRejectedValueOnce(new AxiosError('net', 'ERR_NETWORK'))
      .mockResolvedValueOnce({ data: { deviceId: 7, deviceLabel: 'x', ntaConfigured: true } } as never);
    render(<DeviceGate><div>SEARCH VIEW</div></DeviceGate>);
    expect(await screen.findByText(/エラーが発生しました/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'もう一度' }));
    expect(await screen.findByText('SEARCH VIEW')).toBeTruthy();
    expect(lookupApi.session).toHaveBeenCalledTimes(2);
  });
});
