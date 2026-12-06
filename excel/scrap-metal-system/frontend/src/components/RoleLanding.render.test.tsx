// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import RoleLanding from './RoleLanding';
import { useAuthStore } from '../stores/useAuthStore';

/**
 * 「/」を開いたときの着地点（首页改版 P2・大王 11-06 問答卡②「手机先到首页，电脑不变」）。
 * 判定そのものは navConfig.test.ts の landingPath が守る。ここは「RoleLanding が画面の幅を渡している」ことを守る。
 */
const initialWidth = window.innerWidth;
function setWidth(px: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: px });
}
function mount(role: string) {
  useAuthStore.setState({ role, isAuthenticated: true });
  return render(<MemoryRouter initialEntries={['/']}>
    <Routes>
      <Route path="/" element={<RoleLanding />} />
      <Route path="/dashboard" element={<h1>ホーム</h1>} />
      <Route path="/new-slip" element={<h1>伝票入力</h1>} />
    </Routes>
  </MemoryRouter>);
}
afterEach(() => { cleanup(); setWidth(initialWidth); });

describe('RoleLanding — 「/」の着地点', () => {
  it.each([
    ['ADMIN', 375, 'ホーム'],
    ['ADMIN', 1024, '伝票入力'],
    ['ADMIN', 1920, '伝票入力'],
    ['OPERATOR', 375, '伝票入力'],
    ['OPERATOR', 1920, '伝票入力'],
  ] as const)('%s・幅 %i は「%s」', (role, width, title) => {
    setWidth(width);
    mount(role);
    expect(screen.getByRole('heading', { name: title })).toBeTruthy();
  });
});
