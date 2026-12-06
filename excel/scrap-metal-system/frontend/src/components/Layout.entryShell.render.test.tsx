// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import Layout from './Layout';
import { useLayoutStore, type SidebarPosition } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { useCompanySettingsStore } from '../stores/useCompanySettingsStore';
import { DEFAULT_NAV_ORDER, orderedNavEntries, resolveNavPrefs } from '../navPrefs';
import shellCss from '../styles/entry-shell.css?raw';
import useTourStore from '../stores/useTourStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';

vi.mock('./PageTransition', () => ({ default: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('./MobileBottomNav', () => ({ default: () => null }));
vi.mock('./ShortcutHelpOverlay', () => ({ default: () => null }));
// Force a narrow track: entries after the second link must stay reachable in the real menu.
vi.mock('../hooks/useTrackFit', () => ({
  useTrackFit: () => ({ trackRef: { current: null }, count: 2 }),
}));

function renderLayout(path = '/new-slip') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/new-slip" element={<div>Entry page</div>} />
          <Route path="/history" element={<div>History page</div>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

function BackButton() {
  const navigate = useNavigate();
  return <button onClick={() => navigate(-1)}>Back to history</button>;
}

function renderScrollLayout() {
  return render(
    <MemoryRouter initialEntries={['/history']}>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/history" element={<div>History page</div>} />
          <Route path="/new-slip" element={<><div>Entry page</div><BackButton /></>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  useLayoutStore.setState({
    position: 'top', collapsed: false, pinned: true, resolvedTheme: 'light', locale: 'ja-JP',
    collapsedNavAreas: [],
    navPrefs: { order: ['/history', '/customers', ...DEFAULT_NAV_ORDER.filter(path => !['/history', '/customers'].includes(path))] },
  });
  useAuthStore.setState({ role: 'ADMIN', operatorName: 'Preview operator' });
  useCompanySettingsStore.setState({ settings: { companyName: '青葉金属', logoImage: '/company-logo.png' } });
});
afterEach(cleanup);

describe('order-entry shell keeps the shared navigation contract', () => {
  it('restores the shared main scroll position when browser history returns to a list', () => {
    const { container } = renderScrollLayout();
    const main = container.querySelector<HTMLElement>('main.system-content')!;
    main.scrollTop = 282;

    fireEvent.click(container.querySelector<HTMLAnchorElement>('a[href="/new-slip"]')!);
    expect(screen.getByText('Entry page')).toBeTruthy();
    expect(main.scrollTop).toBe(0);

    main.scrollTop = 47;
    fireEvent.click(screen.getByRole('button', { name: 'Back to history' }));
    expect(screen.getByText('History page')).toBeTruthy();
    expect(main.scrollTop).toBe(282);
  });

  it('uses the entry treatment only on the entry route and removes it on navigation', () => {
    const { container } = renderLayout();
    expect(container.querySelector('.entry-shell')).toBeTruthy();
    const historyLink = container.querySelector<HTMLAnchorElement>('a[data-nav-item][href="/history"]');
    expect(historyLink).toBeTruthy();
    fireEvent.click(historyLink!);
    expect(screen.getByText('History page')).toBeTruthy();
    expect(container.querySelector('.entry-shell')).toBeNull();
  });

  it.each(['ADMIN', 'OPERATOR'])('keeps every %s destination reachable without changing the user order', role => {
    useAuthStore.setState({ role });
    const expected = orderedNavEntries(role, resolveNavPrefs(useLayoutStore.getState().navPrefs));
    const { container } = renderLayout();
    const inline = Array.from(container.querySelectorAll<HTMLAnchorElement>('a[data-nav-item]'));
    expect(inline.map(link => link.getAttribute('href'))).toEqual(expected.map(item => item.to));
    expect(inline[0].getAttribute('href')).toBe('/history');
    expect(inline[1].getAttribute('href')).toBe('/customers');
    expect(inline.slice(2).every(link => link.tabIndex === -1 && link.getAttribute('aria-hidden') === 'true')).toBe(true);
    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-nav-overflow]')!);
    const overflow = Array.from(screen.getByRole('menu').querySelectorAll('a')).map(link => link.getAttribute('href'));
    expect(new Set(overflow)).toEqual(new Set(expected.slice(2).map(item => item.to)));
  });

  it.each([
    { resolvedTheme: 'light' as const, surface: 'rgb(255, 255, 255)', ink: 'rgb(29, 41, 53)', hover: 'rgb(237, 242, 246)' },
    { resolvedTheme: 'dark' as const, surface: 'rgb(28, 39, 52)', ink: 'rgb(234, 240, 246)', hover: 'rgb(43, 58, 76)' },
  ])('keeps navigation and its open overflow consistent in $resolvedTheme mode', ({ resolvedTheme, surface, ink, hover }) => {
    const style = document.createElement('style');
    style.textContent = shellCss;
    document.head.appendChild(style);
    const wasDark = document.documentElement.classList.contains('dark');
    document.documentElement.classList.toggle('dark', resolvedTheme === 'dark');
    useLayoutStore.setState({ resolvedTheme });
    try {
      const { container } = renderLayout();
      expect(getComputedStyle(container.querySelector('.entry-nav')!).backgroundColor).toBe(surface);
      const more = container.querySelector<HTMLButtonElement>('[data-nav-overflow]')!;
      fireEvent.click(more);
      expect(more.getAttribute('aria-expanded')).toBe('true');
      expect(getComputedStyle(more).color).toBe(ink);
      expect(getComputedStyle(more).backgroundColor).toBe(hover);
      expect(screen.getByRole('menu').querySelectorAll('a').length).toBeGreaterThan(0);
      fireEvent.click(more);
      expect(screen.queryByRole('menu')).toBeNull();
    } finally {
      style.remove();
      document.documentElement.classList.toggle('dark', wasDark);
    }
  });

  it.each<SidebarPosition>(['left', 'right', 'top', 'bottom'])('respects saved %s placement while applying the entry treatment', position => {
    useLayoutStore.setState({ position });
    const { container } = renderLayout();
    expect(useLayoutStore.getState().position).toBe(position);
    expect(container.querySelector('.entry-shell')).toBeTruthy();
    expect(container.querySelector(position === 'left' || position === 'right' ? '.nav-sidebar' : '.nav-sidebar-h')).toBeTruthy();
    expect(container.querySelector('a[href="/new-slip"]')?.getAttribute('aria-current')).toBe('page');
  });

  it.each([
    ['left', false], ['right', false], ['top', false], ['top', true], ['bottom', false], ['bottom', true],
  ] as const)('restarts the guide from %s navigation (collapsed: %s) without changing order data', (position, collapsed) => {
    useLayoutStore.setState({ position, collapsed });
    useTourStore.setState({ hasSeenTour: true, tourActive: false, stepIndex: 7 });
    const before = useSlipTabStore.getState();
    renderLayout('/history');
    const restart = screen.getByRole('button', { name: '入力ガイド' });
    fireEvent.click(restart);
    expect(screen.getByText('Entry page')).toBeTruthy();
    expect(useTourStore.getState()).toMatchObject({ hasSeenTour: false, tourActive: true, stepIndex: 0 });
    expect(useSlipTabStore.getState().tabs).toBe(before.tabs);
    expect(useSlipTabStore.getState().activeTabId).toBe(before.activeTabId);
  });

  it('uses the configured logo even when the entry navigation is collapsed', () => {
    useLayoutStore.setState({ collapsed: true });
    renderLayout();
    expect(screen.getByRole('img', { name: '青葉金属' }).getAttribute('src')).toBe('/company-logo.png');
    expect(useLayoutStore.getState().collapsed).toBe(true);
  });
});
