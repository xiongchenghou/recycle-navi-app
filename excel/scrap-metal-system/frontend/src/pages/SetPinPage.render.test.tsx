// @vitest-environment jsdom
//
// 初回 PIN 設定の配線試験。
//
// 統括窓のブラウザ実機確認で見つかった Minor: 設定に成功しても `writeVerifiedUntil` を
// 呼んでいなかったため、設定した直後に開いた保護画面でもう一度 PIN を聞かれていた
// （安全側の壊れ方だが「さっき入れたのに」という体験になる）。
//
// `pinGrace.test.ts` は `writeVerifiedUntil` 自体の丸め処理を守るが、
// **この画面が実際にそれを呼んでいるか**は別問題 — 呼び忘れても pinGrace 側の
// テストは全部緑のまま通る。ここで固定するのはその配線だけ。

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { AxiosError, AxiosHeaders } from 'axios';

const setPinMock = vi.fn();

vi.mock('../api/auth', () => ({
  authApi: {
    setPin: (...a: unknown[]) => setPinMock(...a),
    branding: () => Promise.resolve({ data: {} }),
    marketBoard: () => Promise.resolve({ data: [] }),
  },
}));

import SetPinPage from './SetPinPage';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';

// vitest の jsdom 環境では localStorage が生えていないことがある
// （PinGate.render.test.tsx と同じ理由・同じ最小実装）。
beforeAll(() => {
  if (typeof globalThis.localStorage === 'undefined' || globalThis.localStorage === null) {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, String(v)),
        removeItem: (k: string) => void store.delete(k),
        clear: () => store.clear(),
        key: (i: number) => [...store.keys()][i] ?? null,
        get length() { return store.size; },
      },
    });
  }
});

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname}</div>;
}

async function renderSetPinPage() {
  await act(async () => {
    render(
      <MemoryRouter initialEntries={['/set-pin']}>
        <LocationProbe />
        <Routes>
          <Route path="/set-pin" element={<SetPinPage />} />
          <Route path="/" element={<div data-testid="landed">着地</div>} />
          <Route path="/login" element={<div data-testid="login-page">ログイン画面</div>} />
        </Routes>
      </MemoryRouter>
    );
  });
}

/**
 * `getApiErrorMessage`(ひいては本画面のエラー表示)は `axios.isAxiosError()` で
 * 判定するので、生のオブジェクトリテラルではフォールバック文言に落ちてしまう
 * （実際に最初の版でこれを踏んだ — 素の `{ response: {...} }` を reject すると
 * 「設定できませんでした」しか出ず、後端の理由が届いているかを確認できなかった）。
 * `client.test.ts` の `axiosErrorWithStatus` と同じ組み立て方。
 */
function axiosErrorWithMessage(status: number, error: string): AxiosError {
  const err = new AxiosError('boom');
  err.response = {
    status,
    statusText: '',
    data: { error },
    headers: new AxiosHeaders(),
    config: { headers: new AxiosHeaders() },
  };
  return err;
}

function fillAndSubmit() {
  fireEvent.change(screen.getByLabelText('現在のログインパスワード'), { target: { value: 'pw12345' } });
  fireEvent.change(screen.getByLabelText('新しい PIN（半角数字4桁）'), { target: { value: '1234' } });
  fireEvent.change(screen.getByLabelText('もう一度'), { target: { value: '1234' } });
  fireEvent.click(screen.getByRole('button', { name: '設定する' }));
}

beforeEach(() => {
  localStorage.clear();
  setPinMock.mockReset();
  useAuthStore.setState({
    operatorId: 7, operatorName: 'テスト太郎', loginCode: 'test-taro', role: 'OPERATOR',
    hasPin: false, token: 'tok', isAuthenticated: true, mustChangePassword: false,
  });
  useLayoutStore.setState({ locale: 'ja-JP' });
});

afterEach(() => cleanup());

describe('SetPinPage — V51: 免除は書かない（実時間の関所）', () => {
  it('誰の PIN を設定する画面かを表示し、別の操作員へ切り替えられる', async () => {
    await renderSetPinPage();

    expect(screen.getByText('テスト太郎')).toBeTruthy();
    expect(screen.getByText('ログインID：')).toBeTruthy();
    expect(screen.getByText('test-taro')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '別の操作員でログインし直す' }));

    expect(screen.getByTestId('location-probe').textContent).toBe('/login');
    expect(screen.getByTestId('login-page')).toBeTruthy();
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(useAuthStore.getState().operatorName).toBeNull();
  });

  it('新しい PIN と確認欄は画面上で伏せ字になる', async () => {
    await renderSetPinPage();
    expect((screen.getByLabelText('新しい PIN（半角数字4桁）') as HTMLInputElement).type).toBe('password');
    expect((screen.getByLabelText('もう一度') as HTMLInputElement).type).toBe('password');
  });

  it('貼り付け値は非数字を除いてから4桁へ切り、数字を失わない', async () => {
    await renderSetPinPage();
    const pinInput = screen.getByLabelText<HTMLInputElement>('新しい PIN（半角数字4桁）');
    fireEvent.change(pinInput, { target: { value: '12a34' } });
    expect(pinInput.value).toBe('1234');
  });

  it('🔴 設定に成功しても localStorage に PIN の状態を残さない', async () => {
    setPinMock.mockResolvedValue({ data: { message: 'PIN を設定しました' } });
    await renderSetPinPage();

    fillAndSubmit();

    await waitFor(() => expect(setPinMock).toHaveBeenCalledTimes(1));
    const keys = Object.keys(localStorage).filter(k => k.includes('pin') || k.includes('verified'));
    expect(keys).toEqual([]);
  });

  it('🔴 免除時間の入力欄が復活していない', async () => {
    await renderSetPinPage();
    expect(screen.queryByLabelText(/次に聞かれるまでの時間/)).toBeNull();
  });

  it('setPin に graceHours を渡さない', async () => {
    setPinMock.mockResolvedValue({ data: { message: 'PIN を設定しました' } });
    await renderSetPinPage();

    fillAndSubmit();

    await waitFor(() => expect(setPinMock).toHaveBeenCalledTimes(1));
    const arg = setPinMock.mock.calls[0][0];
    expect(arg).toEqual({ currentPassword: 'pw12345', newPin: '1234' });
    expect('graceHours' in arg).toBe(false);
  });

  it('成功後 hasPin が true になり "/" へ遷移する', async () => {
    setPinMock.mockResolvedValue({ data: { message: 'PIN を設定しました' } });
    await renderSetPinPage();

    fillAndSubmit();

    await waitFor(() => expect(screen.getByTestId('location-probe').textContent).toBe('/'));
    expect(screen.getByTestId('landed')).toBeTruthy();
    expect(useAuthStore.getState().hasPin).toBe(true);
  });

  it('後端が失敗を返したら、遷移もしない・hasPin も変えない', async () => {
    setPinMock.mockRejectedValue(axiosErrorWithMessage(400, '現在のパスワードが違います'));
    await renderSetPinPage();

    fillAndSubmit();

    await waitFor(() => expect(screen.getByText('現在のパスワードが違います')).toBeTruthy());
    expect(screen.getByTestId('location-probe').textContent).toBe('/set-pin');
    expect(useAuthStore.getState().hasPin).toBe(false);
  });
});
