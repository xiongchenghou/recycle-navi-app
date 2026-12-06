// @vitest-environment jsdom
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MobileBottomNav from './MobileBottomNav';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { mobileMoreEntries, mobileTabEntries, resolveNavPrefs } from '../navPrefs';
import { translate } from '../i18n';
import postcss from 'postcss';
import shellCss from '../styles/entry-shell.css?raw';
import useTourStore from '../stores/useTourStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';

const t = (key: Parameters<typeof translate>[1]) => translate('zh-CN', key);
const originalLogout = useAuthStore.getState().logout;
let desktopListeners: Set<(event: MediaQueryListEvent) => void>;

function RouteView() {
  const location = useLocation();
  const navigate = useNavigate();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (location.pathname !== '/new-slip') heading.current?.focus();
  }, [location]);
  return <>
    <h1 ref={heading} tabIndex={-1}>{location.pathname}</h1>
    <button type="button" onClick={() => navigate('/history')}>External navigation</button>
    <input aria-label="Background input" />
  </>;
}

function renderNav() {
  return render(<MemoryRouter initialEntries={['/new-slip']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <MobileBottomNav /><RouteView />
  </MemoryRouter>);
}

function openMenu() {
  const trigger = screen.getByRole('button', { name: t('nav.menu') });
  fireEvent.click(trigger);
  return { trigger, dialog: screen.getByRole('dialog', { name: t('nav.menu') }) };
}

beforeEach(() => {
  desktopListeners = new Set();
  vi.stubGlobal('matchMedia', vi.fn(() => ({
    matches: false,
    addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => desktopListeners.add(listener),
    removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => desktopListeners.delete(listener),
  })));
  const saved = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
    removeItem: (key: string) => saved.delete(key),
  });
  useLayoutStore.setState({ locale: 'zh-CN', navPrefs: null, theme: 'light', resolvedTheme: 'light' });
  useAuthStore.setState({ role: 'ADMIN', operatorName: '現場担当', logout: vi.fn() });
  document.documentElement.classList.remove('dark');
});

afterEach(() => {
  cleanup();
  useAuthStore.setState({ logout: originalLogout });
  document.documentElement.classList.remove('dark');
  vi.unstubAllGlobals();
});

describe('mobile navigation dialog keyboard behavior', () => {
  it('keeps its own drawer visible but yields to an external portal modal until that modal closes', () => {
    const rules: string[] = [];
    postcss.parse(shellCss).walkRules(rule => {
      if (rule.selector.includes('aria-modal') && rule.selector.includes('.system-mobile-nav')) rules.push(rule.toString());
    });
    const style = document.createElement('style');
    style.textContent = `.system-mobile-nav { visibility: visible; pointer-events: auto; }\n${rules.join('\n')}`;
    document.head.append(style);
    const view = (external: boolean) => <MemoryRouter>
      <div className="system-shell"><div className="system-mobile-nav"><MobileBottomNav /></div></div>
      {external && createPortal(<div role="dialog" aria-modal="true" aria-label="External modal"><button>External action</button></div>, document.body)}
    </MemoryRouter>;
    try {
      const { container, rerender } = render(view(false));
      const nav = container.querySelector<HTMLElement>('.system-mobile-nav')!;
      const { dialog } = openMenu();
      expect(getComputedStyle(nav).visibility).toBe('visible');
      expect(getComputedStyle(dialog).visibility).toBe('visible');
      rerender(view(true));
      expect(getComputedStyle(nav).visibility).toBe('hidden');
      expect(getComputedStyle(nav).pointerEvents).toBe('none');
      expect(screen.getByRole('button', { name: 'External action' })).toBeTruthy();
      rerender(view(false));
      expect(getComputedStyle(nav).visibility).toBe('visible');
      expect(getComputedStyle(dialog).visibility).toBe('visible');
      fireEvent.click(within(dialog).getByRole('button', { name: t('nav.menu.close') }));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(getComputedStyle(nav).visibility).toBe('visible');
    } finally { style.remove(); }
  });

  it.each(['hidden', 'aria-hidden', 'inactive-order'])('does not hide navigation for an inactive modal under %s', hiddenBy => {
    const rules: string[] = [];
    postcss.parse(shellCss).walkRules(rule => {
      if (rule.selector.includes('aria-modal') && rule.selector.includes('.system-mobile-nav')) rules.push(rule.toString());
    });
    const style = document.createElement('style');
    style.textContent = `.system-mobile-nav { visibility: visible; pointer-events: auto; }\n${rules.join('\n')}`;
    document.head.append(style);
    try {
      const { container } = render(<MemoryRouter>
        <div className="system-shell">
          <main><div hidden={hiddenBy === 'hidden'} aria-hidden={hiddenBy === 'aria-hidden' ? true : undefined}
            className={hiddenBy === 'inactive-order' ? 'hidden' : undefined}>
            <div role="dialog" aria-modal="true">Inactive dialog</div>
          </div></main>
          <div className="system-mobile-nav"><MobileBottomNav /></div>
        </div>
      </MemoryRouter>);
      const nav = container.querySelector<HTMLElement>('.system-mobile-nav')!;
      expect(getComputedStyle(nav).visibility).toBe('visible');
      expect(getComputedStyle(nav).pointerEvents).toBe('auto');
      const { dialog } = openMenu();
      expect(getComputedStyle(dialog).visibility).toBe('visible');
    } finally { style.remove(); }
  });

  it.each(['ja-JP', 'zh-CN', 'en-US'] as const)('starts the guide from the more menu in %s and releases its focus trap', locale => {
    useLayoutStore.setState({ locale });
    useTourStore.setState({ hasSeenTour: true, tourActive: false, stepIndex: 8 });
    const before = useSlipTabStore.getState();
    renderNav();
    fireEvent.click(screen.getByRole('button', { name: 'External navigation' }));
    expect(screen.getByRole('heading', { name: '/history' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: translate(locale, 'nav.menu') }));
    const restart = screen.getByRole('button', { name: translate(locale, 'tour.restart') });
    fireEvent.click(restart);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('heading', { name: '/new-slip' })).toBeTruthy();
    expect(useTourStore.getState()).toMatchObject({ hasSeenTour: false, tourActive: true, stepIndex: 0 });
    expect(useSlipTabStore.getState().tabs).toBe(before.tabs);
    expect(useSlipTabStore.getState().activeTabId).toBe(before.activeTabId);
    expect(useAuthStore.getState().logout).not.toHaveBeenCalled();
    expect(fireEvent.keyDown(document.body, { key: 'Tab' })).toBe(true);
  });

  it('opens a named dialog and focuses the panel without invoking a navigation or destructive action', () => {
    renderNav();
    const { trigger, dialog } = openMenu();
    expect(trigger.getAttribute('aria-haspopup')).toBe('dialog');
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(trigger.getAttribute('aria-controls')).toBe(dialog.id);
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(document.activeElement).toBe(dialog);
    fireEvent.click(dialog);
    expect(screen.getByRole('dialog')).toBe(dialog);
    expect(screen.getByRole('heading', { name: '/new-slip' })).toBeTruthy();
    expect(useAuthStore.getState().logout).not.toHaveBeenCalled();
  });

  it('contains both Tab boundaries and recovers a Tab from BODY while leaving intermediate links native', () => {
    renderNav();
    const { dialog } = openMenu();
    const first = within(dialog).getByRole('button', { name: t('nav.menu.close') });
    const last = within(dialog).getByRole('button', { name: t('nav.menu.logout') });
    expect(fireEvent.keyDown(dialog, { key: 'Tab' })).toBe(false);
    expect(document.activeElement).toBe(first);
    expect(fireEvent.keyDown(first, { key: 'Tab', shiftKey: true })).toBe(false);
    expect(document.activeElement).toBe(last);
    expect(fireEvent.keyDown(last, { key: 'Tab' })).toBe(false);
    expect(document.activeElement).toBe(first);

    dialog.focus();
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
    last.blur();
    expect(document.activeElement).toBe(document.body);
    fireEvent.keyDown(document.body, { key: 'Tab' });
    expect(document.activeElement).toBe(first);

    const link = within(dialog).getAllByRole('link')[0];
    link.focus();
    expect(fireEvent.keyDown(link, { key: 'Tab' })).toBe(true);
  });

  it('keeps composition cancellation inside IME and returns Escape focus to the menu trigger', () => {
    renderNav();
    const { trigger, dialog } = openMenu();
    fireEvent.keyDown(dialog, { key: 'Escape', isComposing: true });
    fireEvent.keyDown(dialog, { key: 'Escape', keyCode: 229 });
    expect(screen.getByRole('dialog')).toBe(dialog);
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(fireEvent.keyDown(trigger, { key: 'Tab' })).toBe(true);
  });

  it.each(['close button', 'backdrop'])('returns to the menu trigger after %s, including touch-like opening without trigger focus', action => {
    renderNav();
    screen.getByRole('textbox', { name: 'Background input' }).focus();
    const { trigger, dialog } = openMenu();
    fireEvent.click(action === 'backdrop' ? dialog.parentElement! : within(dialog).getByRole('button', { name: t('nav.menu.close') }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('does not consume keys or reclaim focus from another focused dialog', () => {
    renderNav();
    openMenu();
    const other = document.createElement('div');
    other.setAttribute('role', 'dialog'); other.tabIndex = -1;
    document.body.append(other); other.focus();
    try {
      expect(fireEvent.keyDown(other, { key: 'Escape' })).toBe(true);
      expect(fireEvent.keyDown(other, { key: 'Tab' })).toBe(true);
      expect(screen.getAllByRole('dialog')).toHaveLength(2);
      expect(document.activeElement).toBe(other);
    } finally { other.remove(); }
  });

  it('releases the keyboard when Layout switches from touch navigation to a desktop pointer', () => {
    renderNav();
    openMenu();
    expect(window.matchMedia).toHaveBeenCalledWith('(min-width: 768px) and (pointer: fine)');
    act(() => {
      for (const listener of desktopListeners) listener({ matches: true } as MediaQueryListEvent);
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(desktopListeners.size).toBe(0);
    expect(fireEvent.keyDown(document.body, { key: 'Tab' })).toBe(true);
  });

  it('closes after selecting a menu destination without stealing the next page focus', () => {
    renderNav();
    const { dialog } = openMenu();
    const link = within(dialog).getByRole('link', { name: new RegExp(t('nav.menu.products')) });
    link.focus();
    fireEvent.click(link);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: '/products' }));
  });

  it('also closes when navigation is initiated outside the menu', () => {
    renderNav();
    openMenu();
    fireEvent.click(screen.getByRole('button', { name: 'External navigation' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: '/history' }));
  });

  it('keeps theme switching in place and closes before invoking the original logout route', () => {
    renderNav();
    const { dialog } = openMenu();
    const theme = within(dialog).getByRole('button', { name: t('nav.menu.themeToggle') });
    theme.focus();
    fireEvent.click(theme);
    expect(useLayoutStore.getState().resolvedTheme).toBe('dark');
    expect(screen.getByRole('dialog')).toBe(dialog);
    expect(document.activeElement).toBe(theme);
    const logout = within(dialog).getByRole('button', { name: t('nav.menu.logout') });
    expect(logout.classList.contains('nav-logout')).toBe(true);
    fireEvent.click(logout);
    expect(useAuthStore.getState().logout).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('heading', { name: '/login' })).toBeTruthy();
  });

  it.each(['ADMIN', 'OPERATOR'])('preserves the configured mobile order and every permitted %s route', role => {
    useAuthStore.setState({ role });
    const configured = resolveNavPrefs({ mobileOrder: ['/settings/pin', '/history', '/customers', '/new-slip'] });
    act(() => useLayoutStore.setState({ navPrefs: configured }));
    renderNav();
    const actualTabs = within(screen.getByRole('navigation')).getAllByRole('link').map(link => link.getAttribute('href'));
    expect(actualTabs).toEqual(mobileTabEntries(role, configured).map(entry => entry.to));
    const { dialog } = openMenu();
    expect(within(dialog).getAllByRole('link').map(link => link.getAttribute('href')))
      .toEqual(mobileMoreEntries(role, configured).map(entry => entry.to));
    if (role === 'OPERATOR') expect(dialog.querySelector('a[href="/reports"]')).toBeNull();
  });
});
