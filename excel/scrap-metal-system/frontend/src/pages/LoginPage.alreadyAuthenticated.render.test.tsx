// @vitest-environment jsdom
// 首页改版 P2 の守り（A2 審査の非阻断 ①）: ログイン済みで /login を開いたときの転送先。
// ログイン成功の経路は LoginPage.i18n.render.test.tsx が守る。ここは「既にログイン済み」の useEffect の経路だけ。
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import LoginPage from './LoginPage';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';

vi.mock('../api/auth', () => ({ authApi: {
  login: vi.fn(),
  branding: vi.fn().mockResolvedValue({ data: {} }),
  marketBoard: vi.fn().mockResolvedValue({ data: [] }),
} }));

const originalWidth = window.innerWidth;
beforeEach(() => useLayoutStore.setState({ locale: 'ja-JP' }));
afterEach(() => {
  cleanup();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth });
  useAuthStore.setState({ isAuthenticated: false, role: null });
});

describe('ログイン済みで /login を開く', () => {
  it.each([
    ['ADMIN', 375, 'ホーム'],
    ['ADMIN', 767, 'ホーム'],
    ['ADMIN', 768, '伝票入力'],
    ['ADMIN', 1280, '伝票入力'],
    ['OPERATOR', 375, '伝票入力'],
  ] as const)('%s・幅 %i は「%s」へ転送する（ログイン画面は出さない）', async (role, width, title) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    useAuthStore.setState({ isAuthenticated: true, role });
    render(<MemoryRouter initialEntries={['/login']}><Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/dashboard" element={<h1>ホーム</h1>} />
      <Route path="/new-slip" element={<h1>伝票入力</h1>} />
    </Routes></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: title })).toBeTruthy();
    expect(screen.queryByLabelText('ログインID')).toBeNull();
  });
});
