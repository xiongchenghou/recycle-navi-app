// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import SideMenu from './SideMenu';
import { visibleEntries } from '../../navConfig';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useNavMenuStore } from '../../stores/useNavMenuStore';
import { DEFAULT_NAV_MENU_PREFS, type NavMenuPrefs } from '../../utils/navMenu';

vi.mock('../../api/uiPrefs', () => ({ uiPrefsApi: { get: vi.fn(async () => null), put: vi.fn(async () => undefined) } }));

const items = visibleEntries('ADMIN');
const brand = { logoSrc: '', name: '青葉金属', slogan: '' };

function setPrefs(over: Partial<NavMenuPrefs>) {
  useNavMenuStore.setState({
    operatorId: null, // 後端へ保存しに行かない
    prefs: { ...DEFAULT_NAV_MENU_PREFS, favorites: [...DEFAULT_NAV_MENU_PREFS.favorites], ...over },
  });
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SideMenu items={items} side="left" brand={brand} footer={() => null} />
    </MemoryRouter>,
  );
}

const aside = (c: HTMLElement) => c.querySelector('[data-side-menu]') as HTMLElement;
const groupHead = (c: HTMLElement, g: string) => c.querySelector(`[data-group="${g}"]`) as HTMLButtonElement;

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('SideMenu（固定展開）', () => {
  it('🔴 「相場のうごき」は新しいタブで開く（開単の画面を客の前で消さない・大王 2026-11-20）。他の項目は同じタブ', () => {
    setPrefs({ mode: 'pinned', openGroups: ['desk'] });
    const { container } = renderAt('/new-slip');
    const trend = container.querySelector('a[href="/trend"]') as HTMLAnchorElement;
    expect(trend).toBeTruthy();
    expect(trend.getAttribute('target')).toBe('_blank');
    expect(trend.getAttribute('rel')).toBe('noopener noreferrer');
    expect(trend.textContent).toContain('相場のうごき');
    const products = container.querySelector('a[href="/products"]') as HTMLAnchorElement;
    expect(products.getAttribute('target')).toBeNull();
  });
  it('★ の行は「よく使う」の下に ★ 付きで並び、組には二重に出ない', () => {
    setPrefs({ mode: 'pinned', favorites: ['/cash', '/history'], openGroups: ['money'] });
    const { container, getByText } = renderAt('/cash');
    expect(getByText('よく使う')).toBeTruthy();
    const on = [...container.querySelectorAll('[data-star][data-on]')].map(b => b.getAttribute('data-star'));
    expect(on).toEqual(['/cash', '/history']);
    // 開いた「お金・帳簿」には /cash が居ない（★ へ移った）が、他の項目は居る
    expect(container.querySelectorAll('a[href="/cash"]')).toHaveLength(1);
    expect(container.querySelector('a[href="/ledger"]')).toBeTruthy();
  });

  it('組の見出しを押すと開閉し、閉じた組はいま居る頁の名前を見出しに出す', () => {
    setPrefs({ mode: 'pinned', favorites: [], openGroups: [] });
    const { container } = renderAt('/payables');
    const head = groupHead(container, 'money');
    expect(head.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('a[href="/payables"]')).toBeNull();
    expect(head.querySelector('.side-menu__cur')?.textContent).toBe('買掛金');
    // 今の頁を持たない組は件数
    expect(groupHead(container, 'records').querySelector('.side-menu__cur')).toBeNull();
    expect(groupHead(container, 'records').querySelector('.side-menu__cnt')).toBeTruthy();

    fireEvent.click(head);
    expect(head.getAttribute('aria-expanded')).toBe('true');
    const link = container.querySelector('a[href="/payables"]') as HTMLElement;
    expect(link.getAttribute('data-active')).toBe('true');
    expect(head.querySelector('.side-menu__cur')).toBeNull();
  });
});

describe('SideMenu（自動）', () => {
  it('0.5 秒止まるまでは細い列のまま・止まったら開く', () => {
    vi.useFakeTimers();
    setPrefs({ mode: 'auto' });
    const { container } = renderAt('/history');
    const surface = aside(container).firstElementChild as HTMLElement;
    expect(aside(container).hasAttribute('data-expanded')).toBe(false);
    fireEvent.pointerEnter(surface);
    act(() => { vi.advanceTimersByTime(499); });
    expect(aside(container).hasAttribute('data-expanded')).toBe(false);
    act(() => { vi.advanceTimersByTime(1); });
    expect(aside(container).hasAttribute('data-expanded')).toBe(true);
  });
});

describe('SideMenu（⚙設定は巻かない・大王 2026-11-25「设定钉在底部」）', () => {
  const settingsLinks = (c: HTMLElement) => [...c.querySelectorAll('a[href="/settings"]')] as HTMLElement[];

  it.each([
    ['固定展開', { mode: 'pinned' }],
    ['アイコンだけ', { mode: 'icons' }],
    ['自動（細い列）', { mode: 'auto' }],
  ] as const)('🔴 %s: ⚙設定は巻く領域の外に 1 つだけ在り、メニューの nav の中・巻く領域の後ろ', (_name, over) => {
    setPrefs(over);
    const { container } = renderAt('/history');
    const links = settingsLinks(container);
    expect(links).toHaveLength(1);
    expect(links[0].closest('.nav-scroll')).toBeNull();
    const nav = links[0].closest('nav');
    expect(nav?.getAttribute('aria-label')).toBeTruthy();
    const scroll = nav!.querySelector('.nav-scroll')!;
    // 対照: 普通の項目は巻く領域の中に居る（領域そのものを見失っていない）
    expect(scroll.querySelector('a[href="/history"], a[href="/cash"]')).toBeTruthy();
    expect(scroll.compareDocumentPosition(links[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('自動で開いた板でも ⚙設定は巻く領域の外', () => {
    vi.useFakeTimers();
    setPrefs({ mode: 'auto' });
    const { container } = renderAt('/history');
    fireEvent.pointerEnter(aside(container).firstElementChild as HTMLElement);
    act(() => { vi.advanceTimersByTime(500); });
    expect(aside(container).hasAttribute('data-expanded')).toBe(true);
    expect(settingsLinks(container)).toHaveLength(1);
    expect(settingsLinks(container)[0].closest('.nav-scroll')).toBeNull();
  });

  it('「メニューの表示」3 釦は残る（巻く領域の最後）', () => {
    setPrefs({ mode: 'pinned' });
    const { container } = renderAt('/history');
    const radios = [...container.querySelectorAll('[role="radio"][data-mode]')];
    expect(radios).toHaveLength(3);
    expect(radios.every(r => r.closest('.nav-scroll'))).toBe(true);
  });
});

describe('SideMenu（アイコンだけ）', () => {
  it('🔴 組の小窓が画面の下へはみ出すときは上へ寄せる（下の項目が押せなくなる）', () => {
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const fly = this.hasAttribute('data-fly');
      const top = fly ? 600 : 560;
      const height = fly ? 293 : 40;
      return { top, height, bottom: top + height, left: 0, right: 0, width: 0, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
    });
    const before = window.innerHeight;
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 768 });
    try {
      setPrefs({ mode: 'icons' });
      const { container } = renderAt('/history');
      fireEvent.click(container.querySelector('[data-group-icon="records"]') as HTMLElement);
      const fly = container.querySelector('[data-fly="records"]') as HTMLElement;
      expect(fly.style.top).toBe('467px'); // 768 − 293 − 8
    } finally {
      rect.mockRestore();
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: before });
    }
  });
});
