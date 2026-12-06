// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import ChangePasswordPage from './ChangePasswordPage';
import ProtectedRoute from '../components/ProtectedRoute';
import RequireRole from '../components/RequireRole';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';

const changePassword = vi.hoisted(() => vi.fn());
vi.mock('../api/auth', () => ({ authApi: {
  changePassword,
  branding: vi.fn().mockResolvedValue({ data: {} }),
  marketBoard: vi.fn().mockResolvedValue({ data: [] }),
} }));

function Location() {
  return <output aria-label="現在のページ">{useLocation().pathname}</output>;
}
function mount(role = 'OPERATOR', mustChangePassword = true) {
  useAuthStore.setState({
    token: 'old-test-token', operatorId: 41, operatorName: '旧セッション', loginCode: 'old-operator',
    role, isAuthenticated: true, mustChangePassword,
  });
  localStorage.setItem('auth_token', 'old-test-token');
  localStorage.setItem('auth_operator', JSON.stringify({
    operatorId: 41, name: '旧セッション', loginCode: 'old-operator', role, mustChangePassword,
  }));
  return render(<MemoryRouter initialEntries={['/change-password']}>
    <Location />
    <Routes>
      <Route path="/login" element={<><h1>ログイン</h1><Link to="/new-slip">保護画面を直接開く</Link></>} />
      <Route path="/change-password" element={<ProtectedRoute><ChangePasswordPage /></ProtectedRoute>} />
      <Route path="/dashboard" element={<ProtectedRoute><RequireRole roles={['ADMIN']}><h1>管理者ホーム</h1></RequireRole></ProtectedRoute>} />
      <Route path="/new-slip" element={<ProtectedRoute><h1>伝票入力</h1></ProtectedRoute>} />
    </Routes>
  </MemoryRouter>);
}
function fill(newValue = 'new-test-only-password', confirmValue = newValue) {
  fireEvent.change(screen.getByLabelText('現在のパスワード'), { target: { value: 'old-test-only-password' } });
  fireEvent.change(screen.getByLabelText('新しいパスワード'), { target: { value: newValue } });
  fireEvent.change(screen.getByLabelText('新しいパスワード（確認）'), { target: { value: confirmValue } });
}
async function submit() {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'パスワードを変更' })); });
}
beforeEach(() => {
  vi.clearAllMocks();
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  changePassword.mockResolvedValue({ data: {} });
  useLayoutStore.setState({ locale: 'ja-JP' });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('パスワード変更後の役割別着地点', () => {
  it.each([
    ['OPERATOR', true, '/new-slip', '伝票入力'],
    ['ADMIN', true, '/new-slip', '伝票入力'],
    ['OPERATOR', false, '/new-slip', '伝票入力'],
  ] as const)('%s / 初回=%s は権限内の %s に進む', async (role, forced, path, title) => {
    mount(role, forced); fill(); await submit();
    await screen.findByRole('heading', { name: title });
    expect(screen.getByLabelText('現在のページ').textContent).toBe(path);
    expect(screen.queryByText('この機能は管理者（ADMIN）のみ利用できます')).toBeNull();
    expect(useAuthStore.getState().mustChangePassword).toBe(false);
    expect(JSON.parse(localStorage.getItem('auth_operator')!).mustChangePassword).toBe(false);
    expect(changePassword).toHaveBeenCalledWith({ oldPassword: 'old-test-only-password', newPassword: 'new-test-only-password' });
  });

  // 首页改版 P2（大王 11-06 問答卡②「手机先到首页，电脑不变」）
  it('手機（375 幅）の ADMIN はホームへ・同じ幅の OPERATOR は伝票入力へ', async () => {
    const before = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 });
    try {
      mount('ADMIN', true); fill(); await submit();
      await screen.findByRole('heading', { name: '管理者ホーム' });
      expect(screen.getByLabelText('現在のページ').textContent).toBe('/dashboard');
      cleanup();
      mount('OPERATOR', true); fill(); await submit();
      await screen.findByRole('heading', { name: '伝票入力' });
      expect(screen.getByLabelText('現在のページ').textContent).toBe('/new-slip');
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: before });
    }
  });

  it('API失敗では強制変更を解除せず、同じ入力から再試行できる', async () => {
    changePassword.mockRejectedValueOnce(new Error('offline'));
    mount(); fill(); await submit();
    expect(await screen.findByText('パスワード変更に失敗しました')).toBeTruthy();
    expect(screen.getByLabelText('現在のページ').textContent).toBe('/change-password');
    expect(useAuthStore.getState().mustChangePassword).toBe(true);
    expect(JSON.parse(localStorage.getItem('auth_operator')!).mustChangePassword).toBe(true);
    expect(screen.getByLabelText<HTMLInputElement>('新しいパスワード').value).toBe('new-test-only-password');
    await submit(); await screen.findByRole('heading', { name: '伝票入力' });
    expect(changePassword).toHaveBeenCalledTimes(2);
  });

  it('API失敗後も別の操作員へ切り替え、古い強制変更セッションを残さない', async () => {
    changePassword.mockRejectedValueOnce(new Error('offline'));
    mount();
    fill();
    await submit();
    expect(await screen.findByText('パスワード変更に失敗しました')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '別の操作員でログインし直す' }));

    expect(await screen.findByRole('heading', { name: 'ログイン' })).toBeTruthy();
    expect(screen.getByLabelText('現在のページ').textContent).toBe('/login');
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(useAuthStore.getState().mustChangePassword).toBe(false);
    expect(localStorage.getItem('auth_token')).toBeNull();
    expect(localStorage.getItem('auth_operator')).toBeNull();

    fireEvent.click(screen.getByRole('link', { name: '保護画面を直接開く' }));
    expect(await screen.findByRole('heading', { name: 'ログイン' })).toBeTruthy();
    expect(screen.getByLabelText('現在のページ').textContent).toBe('/login');
    expect(screen.queryByRole('heading', { name: '伝票入力' })).toBeNull();
  });

  it('通常の任意変更では操作員切替を追加しない', () => {
    mount('OPERATOR', false);
    expect(screen.queryByRole('button', { name: '別の操作員でログインし直す' })).toBeNull();
  });

  it.each([
    ['short', 'short', '新しいパスワードは6文字以上で設定してください'],
    ['new-test-only-password', 'different-test-only-password', 'パスワードが一致しません'],
  ])('入力検証失敗では送信も遷移もしない: %s', async (password, confirm, message) => {
    mount(); fill(password, confirm); await submit();
    expect(screen.getByText(message)).toBeTruthy();
    expect(changePassword).not.toHaveBeenCalled();
    expect(useAuthStore.getState().mustChangePassword).toBe(true);
    expect(screen.getByLabelText('現在のページ').textContent).toBe('/change-password');
  });

  it('確認用パスワードが不一致の間は送信できず、修正後に有効になる', () => {
    mount();
    fill('new-test-only-password', 'different-test-only-password');

    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'パスワードを変更' }).disabled).toBe(true);
    expect(screen.getByText('パスワードが一致しません')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('新しいパスワード（確認）'), {
      target: { value: 'new-test-only-password' },
    });
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'パスワードを変更' }).disabled).toBe(false);
  });

  it('サーバ確認が終わるまでページと強制変更状態を保つ', async () => {
    let done!: (value: { data: object }) => void;
    changePassword.mockReturnValue(new Promise(resolve => { done = resolve; }));
    mount(); fill(); await submit();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '変更中...' }).disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '別の操作員でログインし直す' }).disabled).toBe(true);
    expect(useAuthStore.getState().mustChangePassword).toBe(true);
    expect(screen.getByLabelText('現在のページ').textContent).toBe('/change-password');
    await act(async () => { done({ data: {} }); });
    await waitFor(() => expect(screen.getByLabelText('現在のページ').textContent).toBe('/new-slip'));
  });
});
