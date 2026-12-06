// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AuthShell, { AUTH_BRANDING_KEY, AUTH_SCENE_KEY } from './AuthShell';
import { useLayoutStore } from '../stores/useLayoutStore';

const branding = vi.hoisted(() => vi.fn());
const marketBoard = vi.hoisted(() => vi.fn());
vi.mock('../api/auth', () => ({
  authApi: {
    branding: (...args: unknown[]) => branding(...args),
    marketBoard: (...args: unknown[]) => marketBoard(...args),
  },
}));

function matchMedia(reduced = false) {
  return vi.fn((query: string) => ({
    matches: reduced && query.includes('prefers-reduced-motion'),
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  vi.stubGlobal('matchMedia', matchMedia(false));
  branding.mockReset().mockResolvedValue({ data: { companyName: '青葉資源', sloganText: '資源を未来へ', logoImage: '/brand.png' } });
  marketBoard.mockReset().mockResolvedValue({ data: [
    { metalType: 'COPPER', price: 1500, priceDate: '2026-09-05' },
    { metalType: 'ALUMINUM', price: 440, priceDate: '2026-09-06' },
  ] });
  useLayoutStore.setState({ locale: 'ja-JP', theme: 'light', resolvedTheme: 'light' });
  document.documentElement.classList.remove('dark');
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.documentElement.classList.remove('dark');
});

describe('immersive authentication scenes（大王 2026-11-16「全按推荐」③: 自動では換えない・端末ごとに覚える）', () => {
  it('does not rotate by itself, however long the page stays open', async () => {
    const { container } = render(<AuthShell immersive><input aria-label="same field" autoFocus /></AuthShell>);
    await act(async () => {});
    const canvas = container.querySelector<HTMLElement>('.auth-showcase')!;
    const field = screen.getByLabelText<HTMLInputElement>('same field');
    expect(canvas.dataset.authScene).toBe('split');
    act(() => vi.advanceTimersByTime(10 * 60_000));
    expect(canvas.dataset.authScene).toBe('split');
    expect(document.activeElement).toBe(field);
  });

  it('switches both directions by hand without remounting the form, and remembers the choice on this device', async () => {
    const { container } = render(<AuthShell immersive><input aria-label="same field" /></AuthShell>);
    await act(async () => {});
    const canvas = container.querySelector<HTMLElement>('.auth-showcase')!;
    const field = screen.getByLabelText('same field');

    fireEvent.click(screen.getByRole('button', { name: '次のログイン表示' }));
    expect(canvas.dataset.authScene).toBe('sculpture');
    expect(localStorage.getItem(AUTH_SCENE_KEY)).toBe('sculpture');
    expect(screen.getByLabelText('same field')).toBe(field);

    fireEvent.click(screen.getByRole('button', { name: '前のログイン表示' }));
    fireEvent.click(screen.getByRole('button', { name: '前のログイン表示' }));
    expect(canvas.dataset.authScene).toBe('city');
    expect(localStorage.getItem(AUTH_SCENE_KEY)).toBe('city');
  });

  it('opens on the background this device chose last time; unknown values fall back to the first', async () => {
    localStorage.setItem(AUTH_SCENE_KEY, 'city');
    const first = render(<AuthShell immersive><input aria-label="field" /></AuthShell>);
    await act(async () => {});
    expect(first.container.querySelector<HTMLElement>('.auth-showcase')!.dataset.authScene).toBe('city');
    first.unmount();

    localStorage.setItem(AUTH_SCENE_KEY, 'not-a-scene');
    const second = render(<AuthShell immersive><input aria-label="field" /></AuthShell>);
    await act(async () => {});
    expect(second.container.querySelector<HTMLElement>('.auth-showcase')!.dataset.authScene).toBe('split');
  });

  it('downloads only the background on screen, in the current theme', async () => {
    localStorage.setItem(AUTH_SCENE_KEY, 'sculpture');
    const { container } = render(<AuthShell immersive><input aria-label="field" /></AuthShell>);
    await act(async () => {});
    expect(container.querySelectorAll('.auth-art-stack picture')).toHaveLength(1);
    expect(container.querySelector('source[media="(max-width: 1199px)"][srcset="/assets/auth/ribbon-sculpture-mobile.webp"]')).toBeTruthy();
    expect(container.querySelector('img[src="/assets/auth/ribbon-sculpture-desktop.webp"]')).toBeTruthy();

    act(() => useLayoutStore.setState({ theme: 'dark', resolvedTheme: 'dark' }));
    expect(container.querySelector('source[srcset="/assets/auth/ribbon-sculpture-night-mobile.webp"]')).toBeTruthy();
    expect(container.querySelector('img[src="/assets/auth/ribbon-sculpture-night-desktop.webp"]')).toBeTruthy();
    expect(container.querySelector('source[srcset="/assets/auth/split-metal-mobile.webp"]')).toBeNull();
  });

  it('uses real branding and per-metal dates', async () => {
    render(<AuthShell immersive><input aria-label="field" /></AuthShell>);
    await act(async () => {});
    expect(screen.getByText('青葉資源')).toBeTruthy();
    expect(screen.getByText('資源を未来へ')).toBeTruthy();
    expect(screen.getByText('¥1,500')).toBeTruthy();
    expect(screen.getByText('¥440')).toBeTruthy();
    expect(screen.getByText('2026-09-05')).toBeTruthy();
    expect(screen.getByText('2026-09-06')).toBeTruthy();
  });

  it('paints the remembered name and logo before the server answers, then refreshes the copy', async () => {
    localStorage.setItem(AUTH_BRANDING_KEY, JSON.stringify({ companyName: '前回の社名', sloganText: '前回の標語', logoImage: '/old-logo.png' }));
    let answer!: (v: unknown) => void;
    branding.mockReset().mockReturnValue(new Promise(r => { answer = r; }));
    const { container } = render(<AuthShell immersive><input aria-label="field" /></AuthShell>);
    expect(screen.getByText('前回の社名')).toBeTruthy();
    expect(container.querySelector('.auth-brand img[src="/old-logo.png"]')).toBeTruthy();

    await act(async () => { answer({ data: { companyName: '新しい社名', sloganText: '新しい標語', logoImage: '/new-logo.png' } }); });
    expect(screen.getByText('新しい社名')).toBeTruthy();
    expect(JSON.parse(localStorage.getItem(AUTH_BRANDING_KEY)!)).toMatchObject({ companyName: '新しい社名', logoImage: '/new-logo.png' });
  });

  it('keeps the text when the logo is too big to remember', async () => {
    const realSet = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (key === AUTH_BRANDING_KEY && value.includes('logoImage')) throw new DOMException('full', 'QuotaExceededError');
      return realSet.call(this, key, value);
    });
    try {
      render(<AuthShell immersive><input aria-label="field" /></AuthShell>);
      await act(async () => {});
      expect(JSON.parse(localStorage.getItem(AUTH_BRANDING_KEY)!)).toEqual({ companyName: '青葉資源', sloganText: '資源を未来へ' });
    } finally {
      spy.mockRestore();
    }
  });
});
