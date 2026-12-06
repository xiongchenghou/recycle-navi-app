// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import IdScanLauncher from './IdScanLauncher';
import { useLayoutStore } from '../../stores/useLayoutStore';
import type { Locale } from '../../i18n/types';

/**
 * 旧写しの自動採用が長引いたとき、帯は描かず（客区を伸ばさない・大王 2026-11-25・最高指示 111）、
 * 今ある小札を<b>その場で</b>青い字に替えて黙らない。入口（押す・▾）は 1 つも減らさない。
 */
beforeEach(() => {
  useLayoutStore.setState({ locale: 'zh-CN' });
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  Object.defineProperty(window, 'matchMedia', { configurable: true,
    value: (q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {} }) });
});
afterEach(cleanup);

const COPIED = { kind: 'copied', dateText: '2026/10/19' } as never;
const mount = (over: Partial<ComponentProps<typeof IdScanLauncher>> = {}) => {
  const onAction = vi.fn();
  const r = render(<IdScanLauncher state={COPIED} availability="online" customerKnown hasImages onAction={onAction} shortable {...over} />);
  return { onAction, ...r };
};
const full = () => document.querySelector('.badge-label__full')?.textContent;

describe('自動採用を待つ間の小札', () => {
  it.each([
    ['zh-CN', 'adopting', '正在沿用旧证件…'], ['zh-CN', 'checking', '正在核对旧证件…'],
    ['ja-JP', 'adopting', '以前の証明書を使用中…'], ['ja-JP', 'checking', '以前の証明書を確認中…'],
    ['en-US', 'adopting', 'Using stored ID…'], ['en-US', 'checking', 'Checking stored ID…'],
  ] as const)('%s %s は「%s」', (locale, phase, text) => {
    useLayoutStore.setState({ locale: locale as Locale });
    mount({ storedFrontPending: phase });
    expect(full()).toBe(text);
    expect(document.querySelector('.badge-label__short')?.textContent).toBeTruthy();
  });

  it.each([[true, true], [true, false], [false, true], [false, false]])('押したときの入口と ▾ は従来どおり（確認待ち %s・画像 %s）', (needsReview, hasImages) => {
    const entries = (storedFrontPending: 'adopting' | null) => {
      const { onAction } = mount({ storedFrontPending, needsReview, hasImages });
      const badge = document.querySelector<HTMLButtonElement>('button:not([data-testid="id-scan-more"])');
      if (badge) fireEvent.click(badge);
      const more = screen.queryByTestId('id-scan-more');
      if (more) fireEvent.click(more);
      const items = screen.queryAllByRole('menuitem').map((e) => e.textContent);
      cleanup();
      return { first: onAction.mock.calls[0]?.[0] ?? null, more: !!more, items };
    };
    const before = entries(null);
    expect(entries('adopting')).toEqual(before);
    if (hasImages || needsReview) expect(before.first).not.toBeNull(); // 空転よけ: 比べる入口が在る
  });

  it('小札の無い客（hidden）でも黙らない。押せない札', () => {
    const { container } = mount({ state: { kind: 'hidden' } as never, storedFrontPending: 'adopting' });
    expect(full()).toBe('正在沿用旧证件…');
    expect(container.querySelector('button')).toBeNull();
  });

  it('修正済・沿用済の札が先（終わった事を「〜中」で隠さない）', () => {
    mount({ storedFrontPending: 'adopting', corrected: { text: '✓ 已修正', title: 'x' } as never });
    expect(document.body.textContent).toContain('已修正');
    expect(document.body.textContent).not.toContain('正在');
    cleanup();
    mount({ storedFrontPending: 'adopting', adoptedRescan: vi.fn() });
    expect(full()).toContain('沿用旧证件');
    expect(screen.getByTestId('stored-front-rescan')).toBeTruthy();
  });

  it('待ちが無ければ従来の札', () => {
    mount({ storedFrontPending: null });
    expect(document.body.textContent).not.toContain('正在');
  });
});
