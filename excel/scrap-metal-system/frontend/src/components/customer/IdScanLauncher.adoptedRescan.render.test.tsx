// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import IdScanLauncher from './IdScanLauncher';
import { useLayoutStore } from '../../stores/useLayoutStore';
import type { IdDocumentAction } from '../../utils/idDocument';

/**
 * 🔴 旧写しを沿用した後の知らせは、顧客名の上の小札を<b>その場で</b>青い「沿用旧证件 日付 ↻」に替える（2026-11-01 に「· ↻ 重扫」の字を ↻ へ縮めた）
 * （D 草稿 v6・大王 2026-10-23）。以前は顧客名の下へ一行を足して明細表を押し下げていた（最高指示 111）。
 * 小札を押すと読み直し、それまでの入口（証件を見る等）は ▾ に残す（出口を減らさない）。
 */
function setViewport(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({ matches: width < 768, media: query, addEventListener: () => {}, removeEventListener: () => {} }),
  });
}

beforeEach(() => { useLayoutStore.setState({ locale: 'zh-CN' }); setViewport(1280); });
afterEach(() => cleanup());

function mount(onRescan = vi.fn(), dateText: string | undefined = '2026/10/19') {
  const onAction = vi.fn<(a: IdDocumentAction) => void>();
  render(<IdScanLauncher state={{ kind: 'copied', dateText } as never} availability="online" customerKnown hasImages
    onAction={onAction} adoptedRescan={onRescan} />);
  return { onAction, onRescan };
}

describe('沿用旧证件の小札（その場で替える）', () => {
  /* 信息行は入力欄と同じ幅（1920 幅で小札に残るのは約 237px）。「· ↻ 重扫」の字は ↻ だけ、日付は今年なら月/日
     （大王 2026-11-01 問答卡）。以前の「以前の証明書 2026/10/18 · ↻ 読み直す」は 299px で右が切れていた */
  it('小札の字が「沿用旧证件 月/日 ↻」になり、押すと読み直す', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-01T10:00:00+09:00'));
    try {
      const { onRescan, onAction } = mount();
      const badge = screen.getByTestId('stored-front-rescan');
      expect(badge.textContent).toContain('沿用旧证件 10/19 ↻');
      expect(badge.textContent).not.toContain('2026/10/19');
      fireEvent.click(badge);
      expect(onRescan).toHaveBeenCalledTimes(1);
      expect(onAction).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('往年の写しは年を落とさない（YY/MM/DD）', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-01T10:00:00+09:00'));
    try {
      mount(vi.fn(), '2025/10/19');
      expect(screen.getByTestId('stored-front-rescan').textContent).toContain('沿用旧证件 25/10/19 ↻');
    } finally {
      vi.useRealTimers();
    }
  });

  it('狭い行（1280 幅）で縮める字「旧证↻」を持つ —— 出し分けは container query（badge-label__short）', () => {
    render(<IdScanLauncher state={{ kind: 'copied', dateText: '2026/10/19' } as never} availability="online" customerKnown hasImages
      onAction={vi.fn()} adoptedRescan={vi.fn()} shortable />);
    const badge = screen.getByTestId('stored-front-rescan');
    expect(badge.querySelector('.badge-label__full')?.textContent).toContain('沿用旧证件');
    expect(badge.querySelector('.badge-label__short')?.textContent).toBe('旧证↻');
  });

  it('日付が無いときは日付なしの字', () => {
    mount(vi.fn(), undefined);
    expect(screen.getByTestId('stored-front-rescan').textContent).toContain('沿用旧证件');
  });

  it('それまでの入口（証件を見る）は ▾ に残る', () => {
    const { onAction } = mount();
    fireEvent.click(screen.getByTestId('id-scan-more'));
    const items = screen.getAllByRole('menuitem');
    expect(items.length).toBeGreaterThanOrEqual(1);
    fireEvent.click(items[0]!);
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it('▾ の一覧は overflow:hidden の信息行の外（body 直下・fixed）に出る —— 切れて「証件を見る」へ届かなくならない', () => {
    const clip = document.createElement('div');
    clip.style.overflow = 'hidden';
    document.body.appendChild(clip);
    render(<IdScanLauncher state={{ kind: 'copied', dateText: '2026/10/19' } as never} availability="online" customerKnown hasImages
      onAction={vi.fn()} adoptedRescan={vi.fn()} />, { container: clip });
    fireEvent.click(screen.getByTestId('id-scan-more'));
    const menu = screen.getByTestId('id-scan-menu');
    expect(clip.contains(menu)).toBe(false);
    expect(menu.parentElement).toBe(document.body);
    expect(menu.className.split(/\s+/)).toContain('fixed');
    // 一覧の中を押しても「外を押した」扱いで閉じない
    fireEvent.mouseDown(screen.getAllByRole('menuitem')[0]!);
    expect(screen.getByTestId('id-scan-menu')).toBeTruthy();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByTestId('id-scan-menu')).toBeNull();
  });

  it('沿用していなければ従来の緑の小札のまま', () => {
    render(<IdScanLauncher state={{ kind: 'copied', dateText: '09/03' } as never} availability="online" customerKnown hasImages onAction={vi.fn()} />);
    expect(screen.queryByTestId('stored-front-rescan')).toBeNull();
  });
});
