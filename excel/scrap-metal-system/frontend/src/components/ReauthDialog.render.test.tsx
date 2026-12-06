// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ReauthDialog, { REAUTH_LAYER } from './ReauthDialog';
import { authApi } from '../api/auth';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { canReauthInPlace, requestReauth, resetReauthForTest } from '../utils/reauth';
import { resetLayerStack, topLayer } from '../utils/layerStack';

vi.mock('../api/auth', () => ({ authApi: { login: vi.fn() } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const OK = { data: { token: 'new', operatorId: 1, operatorName: '試験', role: 'OPERATOR', mustChangePassword: false } };

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  resetReauthForTest();
  resetLayerStack();
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.getState().login('old', 1, '試験', 'OPERATOR', false, 'tanaka');
});
afterEach(() => cleanup());

function open() {
  let outcome: Promise<string> | undefined;
  act(() => { outcome = requestReauth(); });
  return outcome!;
}

describe('期限切れの小窓（大王 2026-11-16「全按推荐」①）', () => {
  it('普段は何も出さず、宿主として名乗るだけ', () => {
    render(<ReauthDialog />);
    expect(canReauthInPlace()).toBe(true);
    expect(screen.queryByTestId('reauth-dialog')).toBeNull();
  });

  it('誰で入っていたかを見せ、パスワードだけで続ける。層の帳簿の最前面に載る', async () => {
    vi.mocked(authApi.login).mockResolvedValueOnce(OK as never);
    render(<ReauthDialog />);
    const outcome = open();
    const dialog = await screen.findByTestId('reauth-dialog');
    expect(dialog.textContent).toContain('tanaka でログインしていました');
    expect(topLayer()).toBe(REAUTH_LAYER);
    const pw = screen.getByLabelText('パスワード');
    expect(document.activeElement).toBe(pw);
    fireEvent.change(pw, { target: { value: 'pw' } });
    fireEvent.click(screen.getByTestId('reauth-continue'));
    await expect(outcome).resolves.toBe('renewed');
    expect(vi.mocked(authApi.login).mock.calls[0][0]).toMatchObject({ loginCode: 'tanaka', password: 'pw' });
    expect(useAuthStore.getState().token).toBe('new');
    await waitFor(() => expect(screen.queryByTestId('reauth-dialog')).toBeNull());
    expect(topLayer()).toBeNull();
  });

  it('背後の画面が光標を取り返しても・捨てても、パスワード欄へ戻す（2026-11-17 開単頁で実測: BODY に落ちていた）', async () => {
    const outside = document.createElement('input');
    document.body.appendChild(outside);
    try {
      render(<ReauthDialog />);
      open();
      await screen.findByTestId('reauth-dialog');
      const pw = screen.getByLabelText('パスワード');
      // 背後の入力欄が光標を取り返す
      act(() => { outside.focus(); });
      await waitFor(() => expect(document.activeElement).toBe(pw));
      // 背後の画面が光標を捨てる（SlipForm は上に層が載ると自分の欄を blur する）
      act(() => { outside.focus(); });
      await waitFor(() => expect(document.activeElement).toBe(pw));
      act(() => { (document.activeElement as HTMLElement).blur(); });
      await waitFor(() => expect(document.activeElement).toBe(pw));
    } finally {
      outside.remove();
    }
  });

  it('Escape では閉じない（閉じると出し直すはずの保存が宙に浮く）・背後へキーを漏らさない', async () => {
    render(<ReauthDialog />);
    open();
    await screen.findByTestId('reauth-dialog');
    const behind = vi.fn();
    window.addEventListener('keydown', behind);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'F2' });
    window.removeEventListener('keydown', behind);
    expect(screen.getByTestId('reauth-dialog')).toBeTruthy();
    expect(behind).not.toHaveBeenCalled();
  });

  it('空のまま押すと言うだけで送らない', async () => {
    render(<ReauthDialog />);
    open();
    fireEvent.click(await screen.findByTestId('reauth-continue'));
    expect(screen.getByText('パスワードを入力してください。')).toBeTruthy();
    expect(authApi.login).not.toHaveBeenCalled();
  });

  it('間違えたら小窓のまま言う（頁は捨てない）', async () => {
    vi.mocked(authApi.login).mockRejectedValueOnce({ isAxiosError: true, response: { status: 401, data: { remainingAttempts: 2 } } });
    render(<ReauthDialog />);
    open();
    fireEvent.change(await screen.findByLabelText('パスワード'), { target: { value: 'x' } });
    fireEvent.click(screen.getByTestId('reauth-continue'));
    expect((await screen.findByTestId('login-invalid')).textContent).toContain('あと 2 回');
    expect(screen.getByTestId('reauth-dialog')).toBeTruthy();
  });

  it('「別の人でログイン」は今の人を出してログイン頁へ（打ちかけは引き継がない）', async () => {
    const assign = vi.fn();
    const original = window.location;
    Object.defineProperty(window, 'location', { configurable: true, value: { ...original, assign } });
    try {
      render(<ReauthDialog />);
      const outcome = open();
      fireEvent.click(await screen.findByTestId('reauth-switch-user'));
      await expect(outcome).resolves.toBe('abandoned');
      expect(assign).toHaveBeenCalledWith('/login?as=other');
      expect(useAuthStore.getState().isAuthenticated).toBe(false);
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: original });
    }
  });
});

describe('管理者が変えたとき、理由を出す（裁定 305〔仮番〕）', () => {
  function openWith(reason: Parameters<typeof requestReauth>[0]) {
    let outcome: Promise<string> | undefined;
    act(() => { outcome = requestReauth(reason); });
    return outcome!;
  }

  it('停止: パスワード欄も「続ける」も無く、出口は「別の人でログイン」だけ（光標もそこ）', async () => {
    render(<ReauthDialog />);
    openWith({ reason: 'DEACTIVATED' });
    await screen.findByTestId('reauth-dialog');
    expect(screen.getByTestId('reauth-title').textContent).toBe('このアカウントは停止されました');
    expect(screen.queryByLabelText('パスワード')).toBeNull();
    expect(screen.queryByTestId('reauth-continue')).toBeNull();
    const out = screen.getByTestId('reauth-switch-user');
    expect(out.textContent).toBe('別の人でログイン');
    expect(document.activeElement).toBe(out);
  });

  it('役割の変更: 前 → 後を見出しに出し、パスワードで続けられる', async () => {
    render(<ReauthDialog />);
    openWith({ reason: 'ROLE_CHANGED', fromRole: 'ADMIN', toRole: 'OPERATOR' });
    await screen.findByTestId('reauth-dialog');
    expect(screen.getByTestId('reauth-title').textContent).toBe('役割が変わりました（管理者 → 操作員）');
    expect(screen.getByLabelText('パスワード')).toBeTruthy();
    expect(screen.getByTestId('reauth-continue')).toBeTruthy();
  });

  it('パスワード再設定: 欄の名前が「仮パスワード」', async () => {
    render(<ReauthDialog />);
    openWith({ reason: 'PASSWORD_RESET' });
    await screen.findByTestId('reauth-dialog');
    expect(screen.getByTestId('reauth-title').textContent).toBe('パスワードが再設定されました');
    expect(screen.getByLabelText('仮パスワード')).toBeTruthy();
  });

  it('理由なしの 401 が後から来ても、先に分かった停止を消さない', async () => {
    render(<ReauthDialog />);
    openWith({ reason: 'DEACTIVATED' });
    openWith(null);
    openWith({ reason: 'LOGGED_OUT_BY_ADMIN' });
    await screen.findByTestId('reauth-dialog');
    expect(screen.getByTestId('reauth-title').textContent).toBe('このアカウントは停止されました');
  });

  it('理由が無ければ従来どおり「期限が切れました」', async () => {
    render(<ReauthDialog />);
    openWith(null);
    await screen.findByTestId('reauth-dialog');
    expect(screen.getByTestId('reauth-title').textContent).toBe('ログインの有効期限が切れました');
  });
});
