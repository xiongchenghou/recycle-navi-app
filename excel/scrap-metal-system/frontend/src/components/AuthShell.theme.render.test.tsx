// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import postcss from 'postcss';
import AuthShell from './AuthShell';
import { Alert, Input } from './ui';
import { useLayoutStore } from '../stores/useLayoutStore';
import tokensCss from '../styles/tokens.css?raw';
import indexCss from '../styles/index.css?raw';
import designCss from '../styles/system-design.css?raw';

// 色の token は 2026-11-18 から tokens.css（index.css が先頭で @import）。?raw は @import を展開しないので本番と同じ順で繋ぐ
const baseCss = `${tokensCss}\n${indexCss}`;

const branding = vi.hoisted(() => vi.fn());
const marketBoard = vi.hoisted(() => vi.fn());
vi.mock('../api/auth', () => ({
  authApi: {
    branding: (...args: unknown[]) => branding(...args),
    marketBoard: (...args: unknown[]) => marketBoard(...args),
  },
}));

let style: HTMLStyleElement;
beforeEach(() => {
  // 社名の控え（AuthShell の AUTH_BRANDING_KEY）を前の例から持ち越さない
  localStorage.clear();
  branding.mockReset().mockResolvedValue({ data: { companyName: '青葉資源', logoImage: '/brand.png' } });
  marketBoard.mockReset().mockResolvedValue({ data: [{ metalType: 'COPPER', price: 1500, priceDate: '2026-09-06' }] });
  useLayoutStore.getState().setTheme('light');
  style = document.createElement('style');
  // Keep the actual root and alert rules; unrelated order-print CSS is not part
  // of this regression. Custom properties are inspected at their defining shell.
  const themeRules = postcss.parse(baseCss).nodes.filter(node => node.type === 'rule'
    && (node.selector === ':root' || node.selector === '.dark' || node.selector.includes('.accent-red')));
  style.textContent = `${themeRules.map(rule => rule.toString()).join('\n')}\n${designCss}`;
  document.head.appendChild(style);
});

afterEach(() => {
  cleanup();
  style.remove();
  useLayoutStore.getState().setTheme('light');
});

describe('authentication follows the application theme', () => {
  it.each([
    { theme: 'light' as const, canvas: '243 244 245', ink: '29 41 53', error: 'rgb(194, 0, 19)' },
    { theme: 'dark' as const, canvas: '18 26 35', ink: '234 240 246', error: 'rgb(252, 165, 165)' },
  ])('keeps the brand, form and error in $theme mode', async ({ theme, canvas, ink, error }) => {
    useLayoutStore.getState().setTheme(theme);
    const { container } = render(<AuthShell><Input label="パスワード" type="password" /><Alert>認証エラー</Alert></AuthShell>);
    await screen.findByText('青葉資源');
    const shell = container.querySelector('.system-auth')!;
    expect(shell.classList.contains('dark')).toBe(false);
    expect(shell.querySelector('.dark')).toBeNull();
    expect(getComputedStyle(shell).getPropertyValue('--layout-bg').trim()).toBe(canvas);
    expect(getComputedStyle(shell).getPropertyValue('--text-primary').trim()).toBe(ink);
    expect(container.querySelector('.system-auth__canvas')!.classList.contains('bg-surface')).toBe(true);
    expect(container.querySelector('.system-auth__form')!.classList.contains('bg-surface-card')).toBe(true);
    expect(container.querySelector('[style*="background-color"]:not(aside span)')).toBeNull();
    expect(getComputedStyle(screen.getByRole('alert')).color).toBe(error);
    expect(container.querySelector('img')!.getAttribute('src')).toBe('/brand.png');
    expect(screen.getByText('¥1,500')).toBeTruthy();
  });

  it('changes theme without remounting password input, losing focus or reloading branding', async () => {
    const { container } = render(<AuthShell><Input label="パスワード" type="password" /><Alert>認証エラー</Alert></AuthShell>);
    await screen.findByText('青葉資源');
    const input = screen.getByLabelText<HTMLInputElement>('パスワード');
    fireEvent.change(input, { target: { value: 'test-only-password' } });
    input.focus();

    for (const theme of ['dark', 'light'] as const) {
      act(() => useLayoutStore.getState().setTheme(theme));
      expect(screen.getByLabelText('パスワード')).toBe(input);
      expect(input.value).toBe('test-only-password');
      expect(document.activeElement).toBe(input);
      expect(Boolean(input.closest('.dark'))).toBe(theme === 'dark');
      expect(getComputedStyle(screen.getByRole('alert')).color).toBe(theme === 'dark' ? 'rgb(252, 165, 165)' : 'rgb(194, 0, 19)');
    }
    expect(container.querySelector('.system-auth.dark')).toBeNull();
    expect(branding).toHaveBeenCalledTimes(1);
    expect(marketBoard).toHaveBeenCalledTimes(1);
  });

  it('keeps the form and theme-aware fallback identity when public branding requests fail', async () => {
    branding.mockRejectedValue(new Error('branding unavailable'));
    marketBoard.mockRejectedValue(new Error('board unavailable'));
    const { container } = render(<AuthShell><Input label="ログインID" /></AuthShell>);
    await act(async () => {});
    expect(screen.getByText('仁和商事株式会社')).toBeTruthy();
    expect(container.querySelector<HTMLImageElement>('img[src="/assets/auth/login-brand-red.png"]')).toBeTruthy();
    expect(screen.getByLabelText('ログインID')).toBeTruthy();
    expect(container.querySelector('.dark')).toBeNull();
  });
});
