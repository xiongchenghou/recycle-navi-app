// @vitest-environment jsdom
//
// 🔴 ルーターの<b>外</b>から画面を移せることを、実物の `BrowserRouter` で固定する。
//
// 純関数のテストにしても意味が無い —— 守りたいのは「`pushState` だけでは
// React Router が気づかない」という<b>相手の挙動</b>のほうだから。
// `popstate` を撒く 1 行を落としても、URL は変わるので素朴な断言は緑のまま通る。

import { render, screen, act, cleanup } from '@testing-library/react';
import { describe, it, expect, afterEach } from 'vitest';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { navigateApp } from './appNavigator';

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

function mount(at: string) {
  window.history.replaceState(null, '', at);
  render(
    <BrowserRouter>
      <Routes>
        <Route path="/history" element={<div>取引履歴</div>} />
        <Route path="/new-slip" element={<div>伝票入力</div>} />
      </Routes>
    </BrowserRouter>
  );
}

describe('navigateApp — ルーターの外から画面を移す', () => {
  it('🔴 画面が実際に入れ替わる（URL だけ変えて終わらない）', async () => {
    mount('/history');
    expect(screen.getByText('取引履歴')).toBeTruthy();

    await act(async () => {
      expect(navigateApp('/new-slip')).toBe(true);
    });

    expect(screen.getByText('伝票入力')).toBeTruthy();
    expect(screen.queryByText('取引履歴')).toBeNull();
    expect(window.location.pathname).toBe('/new-slip');
  });

  it('すでにその場所なら何もしない（履歴に同じ項目を積まない）', async () => {
    mount('/new-slip');
    await act(async () => {
      expect(navigateApp('/new-slip')).toBe(false);
    });
    expect(screen.getByText('伝票入力')).toBeTruthy();
  });
});
