// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import LoginPage, { REMEMBER_KEY } from './LoginPage';
import { authApi } from '../api/auth';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { RETRY_INTERVAL_MS } from '../utils/loginOutcome';

vi.mock('../api/auth', () => ({ authApi: {
  login: vi.fn(),
  branding: vi.fn().mockResolvedValue({ data: {} }),
  marketBoard: vi.fn().mockResolvedValue({ data: [] }),
} }));

const OK = { data: { token: 't', operatorId: 1, operatorName: '試験', role: 'OPERATOR', mustChangePassword: false } };
const err = (status: number | null, data: object = {}) => ({
  isAxiosError: true, response: status == null ? undefined : { status, data },
});

function Where() {
  const l = useLocation();
  return <p data-testid="where">{l.pathname}{l.search}</p>;
}

function renderLogin(entry = '/login') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}

const idBox = () => screen.getByLabelText('ログインID') as HTMLInputElement;
const pwBox = () => screen.getByLabelText('パスワード') as HTMLInputElement;
const press = () => fireEvent.click(screen.getByRole('button', { name: 'ログイン' }));
function fill(id: string, pw: string) {
  fireEvent.change(idBox(), { target: { value: id } });
  fireEvent.change(pwBox(), { target: { value: pw } });
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ isAuthenticated: false, role: null, token: null });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('④ ID を覚えている端末', () => {
  it('開いたら光標はパスワード欄。「別の人でログイン」で ID を空にして ID 欄へ', () => {
    localStorage.setItem(REMEMBER_KEY, 'tanaka');
    renderLogin();
    expect(idBox().value).toBe('tanaka');
    expect(document.activeElement).toBe(pwBox());
    fireEvent.click(screen.getByTestId('login-switch-user'));
    expect(idBox().value).toBe('');
    expect(document.activeElement).toBe(idBox());
    expect(screen.queryByTestId('login-switch-user')).toBeNull();
  });

  it('期限切れの小窓で「別の人」を選んで来たら（?as=other）、覚えた ID を出さず ID 欄から', () => {
    localStorage.setItem(REMEMBER_KEY, 'tanaka');
    renderLogin('/login?as=other');
    expect(idBox().value).toBe('');
    expect(document.activeElement).toBe(idBox());
    expect(screen.queryByTestId('login-switch-user')).toBeNull();
    // 覚えた ID 自体は消さない（新しい人が入れば、その人の ID で上書きされる）
    expect(localStorage.getItem(REMEMBER_KEY)).toBe('tanaka');
  });

  it('覚えていない端末は ID 欄から・「別の人」は出さない', () => {
    renderLogin();
    expect(document.activeElement).toBe(idBox());
    expect(screen.queryByTestId('login-switch-user')).toBeNull();
  });
});

describe('⑧ 小さな直し', () => {
  it('保存の切替を切ったら、その場で覚えた ID を消す', () => {
    localStorage.setItem(REMEMBER_KEY, 'tanaka');
    renderLogin();
    const sw = screen.getByTestId('login-remember');
    expect(sw.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(sw);
    expect(localStorage.getItem(REMEMBER_KEY)).toBeNull();
  });

  it('全角で打った ID は半角になる', () => {
    renderLogin();
    fireEvent.change(idBox(), { target: { value: 'ｔａｎａｋａ' } });
    expect(idBox().value).toBe('tanaka');
  });

  it('釦は灰色にしない。空のまま押すと、どこが空かを言ってそこへ光標', () => {
    renderLogin();
    expect((screen.getByRole('button', { name: 'ログイン' }) as HTMLButtonElement).disabled).toBe(false);
    press();
    expect(screen.getByText('ログインIDとパスワードを入力してください', { selector: '[role="alert"], [role="alert"] *' })).toBeTruthy();
    fireEvent.change(idBox(), { target: { value: 'tanaka' } });
    press();
    expect(screen.getByText('パスワードを入力してください。')).toBeTruthy();
    expect(document.activeElement).toBe(pwBox());
    expect(authApi.login).not.toHaveBeenCalled();
  });

  it('端末の目印を送る', async () => {
    vi.mocked(authApi.login).mockResolvedValueOnce(OK as never);
    renderLogin();
    fill('tanaka', 'pw');
    press();
    await waitFor(() => expect(authApi.login).toHaveBeenCalled());
    expect(vi.mocked(authApi.login).mock.calls[0][0]).toMatchObject({ loginCode: 'tanaka', password: 'pw', deviceId: expect.stringMatching(/^[A-Za-z0-9_-]{8,64}$/) });
  });

  it('入ったら元の頁へ戻る（next）。外のサイトへは行かない', async () => {
    vi.mocked(authApi.login).mockResolvedValue(OK as never);
    renderLogin(`/login?next=${encodeURIComponent('/transactions?q=1')}`);
    fill('tanaka', 'pw');
    press();
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/transactions?q=1'));
    cleanup();
    useAuthStore.setState({ isAuthenticated: false, role: null, token: null });
    renderLogin(`/login?next=${encodeURIComponent('//evil.example')}`);
    fill('tanaka', 'pw');
    press();
    await waitFor(() => expect(screen.getByTestId('where').textContent).not.toContain('evil'));
  });
});

describe('② 間違い・締め出し', () => {
  it('間違えたらパスワードを丸ごと選ぶ。残り 2 回から「あと N 回」', async () => {
    vi.mocked(authApi.login).mockRejectedValueOnce(err(401, { remainingAttempts: 3 }));
    renderLogin();
    fill('tanaka', 'wrong');
    press();
    await screen.findByTestId('login-invalid');
    // 光標を移して丸ごと選ぶのは知らせが描かれた後の effect。CI の忙しい時は ID 欄に光標が残ったまま
    // 見てしまい時々赤かった（2026-11）—— 移るまで待つ
    await waitFor(() => {
      expect(document.activeElement).toBe(pwBox());
      expect([pwBox().selectionStart, pwBox().selectionEnd]).toEqual([0, 5]);
    });
    expect(screen.queryByText(/あと 3 回/)).toBeNull();

    vi.mocked(authApi.login).mockRejectedValueOnce(err(401, { remainingAttempts: 2 }));
    press();
    await waitFor(() => expect(screen.getByText(/あと 2 回でロックされます/)).toBeTruthy());
  });

  it.each([
    ['DEVICE', 'このパソコンではあと 15:00'],
    ['ACCOUNT', '全端末であと 15:00'],
  ] as const)('%s の締め出しは誰が止められたかを言い、管理者への道を出す', async (scope, phrase) => {
    vi.mocked(authApi.login).mockRejectedValueOnce(err(429, { retryAfterSeconds: 900, lockScope: scope }));
    renderLogin();
    fill('tanaka', 'wrong');
    press();
    const box = await screen.findByTestId('login-locked');
    expect(box.textContent).toContain(phrase);
    expect(box.textContent).toContain('管理者に「ロック解除」');
    expect(screen.getByRole('button', { name: 'ログイン' }).getAttribute('aria-disabled')).toBeNull();
  });

  it('締め出し中でも押せば後端に聞き直す。管理者が解いていればその場で入れる（数え直しを待たせない・Codex 査読 P2）', async () => {
    vi.mocked(authApi.login)
      .mockRejectedValueOnce(err(429, { retryAfterSeconds: 900, lockScope: 'ACCOUNT' }))
      .mockRejectedValueOnce(err(429, { retryAfterSeconds: 840, lockScope: 'ACCOUNT' }))
      .mockResolvedValueOnce(OK as never);
    renderLogin();
    fill('tanaka', 'pw');
    press();
    await screen.findByTestId('login-locked');
    // まだ解かれていない → 後端の今の残り時間に合わせる
    press();
    await waitFor(() => expect(screen.getByTestId('login-locked').textContent).toContain('14:00'));
    // 管理者が解いた → そのまま入る
    press();
    await waitFor(() => expect(screen.getByTestId('where')).toBeTruthy());
    expect(authApi.login).toHaveBeenCalledTimes(3);
  });

  it('別の ID に打ち替えたら、画面の錠は外して後端に聞き直す（錠は ID×端末・2026-11-17 実測で別の人まで押せなかった）', async () => {
    vi.mocked(authApi.login)
      .mockRejectedValueOnce(err(429, { retryAfterSeconds: 900, lockScope: 'DEVICE' }))
      .mockResolvedValueOnce(OK as never);
    renderLogin();
    fill('tanaka', 'wrong');
    press();
    await screen.findByTestId('login-locked');
    // パスワードだけ打ち直しても錠は残る（同じ ID）
    fireEvent.change(pwBox(), { target: { value: 'again' } });
    expect(screen.getByTestId('login-locked')).toBeTruthy();
    fill('suzuki', 'pw');
    expect(screen.queryByTestId('login-locked')).toBeNull();
    press();
    await waitFor(() => expect(authApi.login).toHaveBeenCalledTimes(2));
    expect(vi.mocked(authApi.login).mock.calls[1][0]).toMatchObject({ loginCode: 'suzuki' });
  });
});

describe('⑤ 更新中・つながらない', () => {
  it('失敗と言わずに自分でやり直し、つながったらそのまま入る', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(authApi.login)
      .mockRejectedValueOnce(err(503))
      .mockRejectedValueOnce(err(null))
      .mockResolvedValueOnce(OK as never);
    renderLogin();
    fill('tanaka', 'pw');
    press();
    expect((await screen.findByTestId('login-retrying')).textContent).toContain('サーバーを更新中です');
    await act(async () => { await vi.advanceTimersByTimeAsync(RETRY_INTERVAL_MS); });
    await waitFor(() => expect(screen.getByTestId('login-retrying').textContent).toContain('サーバーにつながりません'));
    await act(async () => { await vi.advanceTimersByTimeAsync(RETRY_INTERVAL_MS); });
    await waitFor(() => expect(screen.getByTestId('where')).toBeTruthy());
    expect(authApi.login).toHaveBeenCalledTimes(3);
  });

  it('「やめる」で止まり、もう送らない', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(authApi.login).mockRejectedValue(err(504));
    renderLogin();
    fill('tanaka', 'pw');
    press();
    fireEvent.click(await screen.findByTestId('login-retry-stop'));
    expect(screen.queryByTestId('login-retrying')).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(RETRY_INTERVAL_MS * 3); });
    expect(authApi.login).toHaveBeenCalledTimes(1);
  });
});
