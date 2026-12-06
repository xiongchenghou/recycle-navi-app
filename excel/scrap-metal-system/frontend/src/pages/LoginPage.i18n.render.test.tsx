// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import LoginPage from './LoginPage';
import { authApi } from '../api/auth';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';

vi.mock('../api/auth', () => ({ authApi: {
  login: vi.fn(),
  branding: vi.fn().mockResolvedValue({ data: {} }),
  marketBoard: vi.fn().mockResolvedValue({ data: [] }),
} }));

beforeAll(() => {
  if (!globalThis.localStorage) {
    const values = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => void values.set(key, String(value)),
        removeItem: (key: string) => void values.delete(key),
        clear: () => values.clear(),
        key: (index: number) => [...values.keys()][index] ?? null,
        get length() { return values.size; },
      },
    });
  }
});

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  useAuthStore.setState({ isAuthenticated: false, role: null });
});
afterEach(() => cleanup());

const loginLabels = {
  'ja-JP': { loginId: 'ログインID', password: 'パスワード', action: 'ログイン' },
  'zh-CN': { loginId: '登录ID', password: '密码', action: '登录' },
  'en-US': { loginId: 'Login ID', password: 'Password', action: 'Sign in' },
} as const;

function loginError(status: number, message?: string) {
  return {
    isAxiosError: true,
    response: { status, data: message ? { message } : {} },
  };
}

async function submitRejectedLogin(locale: keyof typeof loginLabels, error: unknown) {
  useLayoutStore.setState({ locale });
  vi.mocked(authApi.login).mockRejectedValueOnce(error);
  render(<MemoryRouter><LoginPage /></MemoryRouter>);

  const labels = loginLabels[locale];
  fireEvent.change(screen.getByLabelText(labels.loginId), { target: { value: 'operator' } });
  fireEvent.change(screen.getByLabelText(labels.password), { target: { value: 'wrong-password' } });
  fireEvent.click(screen.getByRole('button', { name: labels.action }));
}

describe('LoginPage i18n', () => {
  it.each([
    ['ja-JP', 'ログイン', 'ログインID', 'パスワードを表示', 'ID・パスワードが分からないときは管理者へ。その場で再設定できます。'],
    ['zh-CN', '登录', '登录ID', '显示密码', '不知道 ID 或密码时请找管理员，可当场重设。'],
    ['en-US', 'Sign in', 'Login ID', 'Show password', 'Forgot your ID or password? Ask an administrator — they can reset it on the spot.'],
  ] as const)('%s の操作文言を表示する', (locale, title, loginId, showPassword, help) => {
    useLayoutStore.setState({ locale });
    render(<MemoryRouter><LoginPage /></MemoryRouter>);
    expect(screen.getByRole('heading', { name: title })).toBeTruthy();
    expect(screen.getByLabelText(loginId)).toBeTruthy();
    expect(screen.getByRole('button', { name: showPassword })).toBeTruthy();
    expect(screen.getByText(help)).toBeTruthy();
    expect(screen.getByRole('button', { name: '中文' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '日本語' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'EN' })).toBeTruthy();
  });

  it.each([
    ['ja-JP', 'ログインIDまたはパスワードが正しくありません'],
    ['zh-CN', '登录ID或密码不正确'],
    ['en-US', 'Invalid login ID or password'],
  ] as const)('%s の401は資格情報を列挙しない現地語メッセージを表示する', async (locale, expected) => {
    await submitRejectedLogin(locale, loginError(401, 'ログインIDまたはパスワードが正しくありません'));

    expect(await screen.findByText(expected)).toBeTruthy();
  });

  it.each([
    ['ja-JP', 'ログイン要求が拒否されました。しばらくしてから再試行してください'],
    ['zh-CN', '登录请求被拒绝，请稍后重试'],
    ['en-US', 'The sign-in request was rejected. Please try again later.'],
  ] as const)('%s の403は権限不足ではなく要求拒否を表示する', async (locale, expected) => {
    await submitRejectedLogin(locale, loginError(403, 'この操作を行う権限がありません'));

    expect(await screen.findByText(expected)).toBeTruthy();
  });

  it('503の具体的なサービス側メッセージはそのまま表示し、失敗とは言わず自分でやり直す', async () => {
    await submitRejectedLogin('zh-CN', loginError(503, 'サービスはメンテナンス中です'));

    expect(await screen.findByText('サービスはメンテナンス中です')).toBeTruthy();
    expect(screen.getByTestId('login-retrying').textContent).toContain('正在自动重试（第 1 次）');
  });

  it('keeps programmatic autofocus without freezing and completes the real auth-store success path', async () => {
    useLayoutStore.setState({ locale: 'en-US' });
    vi.mocked(authApi.login).mockResolvedValueOnce({ data: {
      token: 'isolated-test-token', operatorId: 7, operatorName: 'Test Operator', role: 'OPERATOR', mustChangePassword: false,
    } } as never);
    render(<MemoryRouter><LoginPage /></MemoryRouter>);
    const loginId = screen.getByLabelText<HTMLInputElement>('Login ID');
    expect(document.activeElement).toBe(loginId);

    fireEvent.change(loginId, { target: { value: 'operator' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'correct-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => expect(useAuthStore.getState().isAuthenticated).toBe(true));
    expect(useAuthStore.getState().operatorName).toBe('Test Operator');
  });
  // 首页改版 P2（大王 11-06 問答卡②「手机先到首页，电脑不变」）
  it.each([
    ['ADMIN', 375, 'ホーム'],
    ['ADMIN', 1280, '伝票入力'],
    ['OPERATOR', 375, '伝票入力'],
  ] as const)('ログイン後の着地点: %s・幅 %i は「%s」', async (role, width, title) => {
    const before = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    try {
      useLayoutStore.setState({ locale: 'ja-JP' });
      vi.mocked(authApi.login).mockResolvedValueOnce({ data: {
        token: 'isolated-test-token', operatorId: 7, operatorName: 'Test', role, mustChangePassword: false,
      } } as never);
      render(<MemoryRouter initialEntries={['/login']}><Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/dashboard" element={<h1>ホーム</h1>} />
        <Route path="/new-slip" element={<h1>伝票入力</h1>} />
      </Routes></MemoryRouter>);
      fireEvent.change(screen.getByLabelText('ログインID'), { target: { value: 'someone' } });
      fireEvent.change(screen.getByLabelText('パスワード'), { target: { value: 'correct-password' } });
      fireEvent.click(screen.getByRole('button', { name: 'ログイン' }));
      expect(await screen.findByRole('heading', { name: title })).toBeTruthy();
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: before });
    }
  });

  // 変異検査 11-18: 「ログイン済みで /login を開いた」側の着地を固定の '/new-slip' にしても、上の 3 例は緑のままだった
  it.each([
    ['ADMIN', 375, 'ホーム'],
    ['ADMIN', 1280, '伝票入力'],
  ] as const)('🔴 ログイン済みで /login を開いたら幅を見て着地する: %s・幅 %i は「%s」', async (role, width, title) => {
    const before = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    try {
      useLayoutStore.setState({ locale: 'ja-JP' });
      useAuthStore.setState({ isAuthenticated: true, role });
      render(<MemoryRouter initialEntries={['/login']}><Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/dashboard" element={<h1>ホーム</h1>} />
        <Route path="/new-slip" element={<h1>伝票入力</h1>} />
      </Routes></MemoryRouter>);
      expect(await screen.findByRole('heading', { name: title })).toBeTruthy();
      expect(authApi.login).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: before });
    }
  });
});
