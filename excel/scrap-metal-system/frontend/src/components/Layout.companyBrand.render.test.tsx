// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import Layout from './Layout';
import { useLayoutStore, type SidebarPosition } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { useCompanySettingsStore } from '../stores/useCompanySettingsStore';
import { DEFAULT_NAV_ORDER } from '../navPrefs';
import { useNavMenuStore } from '../stores/useNavMenuStore';
import { DEFAULT_DOCUMENT_TITLE, resetCompanyDocumentTitleForTest } from '../utils/companyDocumentTitle';

/**
 * 左上（縦メニュー）・上バーの会社名は会社設定から来る —— <b>Layout が自分で取りに行く</b>。
 *
 * 2026-08-17 の掃除で取得を呼んでいた部品ごと消え、以後 PC では誰も `/auth/branding` を呼ばず、
 * DB に正しい社名が在るのに仮の「金属スクラップ／株式会社」が出続けた（2026-11-21 大王指摘）。
 * 他の Layout の描画テストは store へ社名を直接入れているので、この欠落を検知できなかった。
 * ここは<b>store を空のまま</b>描き、通信の結果が画面へ届くことを確かめる。
 */
const get = vi.hoisted(() => vi.fn());
const brandingCalls = () => get.mock.calls.filter(([url]) => url === '/auth/branding');
vi.mock('../api/client', () => ({ default: { get } }));
vi.mock('./PageTransition', () => ({ default: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('./MobileBottomNav', () => ({ default: () => null }));
vi.mock('./ShortcutHelpOverlay', () => ({ default: () => null }));
vi.mock('../hooks/useTrackFit', () => ({
  useTrackFit: (n: number) => ({ trackRef: { current: null }, count: n }),
}));

const FAKE_NAMES = ['金属スクラップ', '金属废料回收', 'Metal Scrap'];

function renderLayout(position: SidebarPosition) {
  useLayoutStore.setState({ position });
  return render(
    <MemoryRouter initialEntries={['/history']}>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/history" element={<div>History page</div>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  get.mockReset();
  useLayoutStore.setState({ position: 'left', collapsed: false, pinned: true, resolvedTheme: 'light', locale: 'ja-JP', collapsedNavAreas: [], navPrefs: { order: DEFAULT_NAV_ORDER } });
  useAuthStore.setState({ role: 'OPERATOR', operatorId: 7, isAuthenticated: true, operatorName: 'Preview' });
  useCompanySettingsStore.setState({ settings: null, loaded: false });
  // 縦メニューは開いた形で描く（アイコンだけの形は社名を文字で出さない）
  useNavMenuStore.setState(st => ({ prefs: { ...st.prefs, mode: 'pinned' } }));
});
afterEach(cleanup);

describe('ナビの会社名は会社設定から取りに行く', () => {
  for (const position of ['left', 'top'] as const) {
    it(`${position}: 開いたら /auth/branding を呼び、届いた社名を出す`, async () => {
      get.mockImplementation(async (url: string) => (url === '/auth/branding'
        ? { status: 200, data: { companyName: '仁和商事(株)', sloganText: '街の金属を、次の資源へ。', logoImage: '/company-logo.png' } }
        : { status: 200, data: {} }));
      const { container } = renderLayout(position);
      await waitFor(() => expect(brandingCalls()).toHaveLength(1));
      await waitFor(() => expect(container.textContent).toContain('仁和商事(株)'));
      for (const fake of FAKE_NAMES) expect(container.textContent).not.toContain(fake);
      expect(container.querySelector('img[src="/company-logo.png"]')).toBeTruthy();
    });
  }

  it('届くまで・取得に失敗したときは、仮の社名を出さない', async () => {
    get.mockImplementation(async (url: string) => {
      if (url === '/auth/branding') throw new Error('network');
      return { status: 200, data: {} };
    });
    const { container } = renderLayout('left');
    await waitFor(() => expect(brandingCalls()).toHaveLength(1));
    expect(container.querySelector('a[href="/history"]')).toBeTruthy(); // 陽性対照: メニューは描かれている
    for (const fake of FAKE_NAMES) expect(container.textContent).not.toContain(fake);
  });

  it('会社設定に社名がまだ無い導入直後だけ、仮の名前を出す', async () => {
    get.mockImplementation(async () => ({ status: 200, data: {} }));
    const { container } = renderLayout('left');
    await waitFor(() => expect(container.textContent).toContain('金属スクラップ'));
  });
});

describe('タブ名も会社設定の社名になる（2026-11-22 大王裁定）', () => {
  beforeEach(() => {
    resetCompanyDocumentTitleForTest();
    document.title = DEFAULT_DOCUMENT_TITLE;
    get.mockImplementation(async (url: string) => (url === '/auth/branding'
      ? { status: 200, data: { companyName: '仁和商事(株)', sloganText: '', logoImage: '' } }
      : { status: 200, data: {} }));
  });

  it('社名が届いたらタブ名が社名になる', async () => {
    renderLayout('left');
    await waitFor(() => expect(document.title).toBe('仁和商事(株)'));
  });

  it('印刷などが差し替えたタブ名は、社名が後から届いても上書きしない', async () => {
    document.title = '伝票_100123';
    const { container } = renderLayout('left');
    await waitFor(() => expect(container.textContent).toContain('仁和商事(株)')); // 陽性対照: 社名は届いた
    expect(document.title).toBe('伝票_100123');
  });
});
