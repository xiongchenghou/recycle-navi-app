// @vitest-environment jsdom
//
// 徽章そのものの描画。判断（何を出すか）は utils/idDocument.test.ts が固定しているので、
// ここで見るのは「決まった state が、押せる形・読める文言・現場で押せる寸法で出るか」だけ。
//
// ⚠️ 既定ロケールは中文（DEFAULT_LOCALE='zh-CN'）。日本語の断言を書くなら
// 明示的に切り替える（手本: ConfirmDialog.render.test.tsx:26）。

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import IdDocumentBadge from './IdDocumentBadge';
import { useLayoutStore } from '../../stores/useLayoutStore';

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
});
afterEach(cleanup);

describe('IdDocumentBadge', () => {
  it('hidden は何も描かない（DOM に痕跡を残さない）', () => {
    const { container } = render(<IdDocumentBadge state={{ kind: 'hidden' }} onClick={() => {}} />);
    expect(container.firstChild).toBeNull();
  });

  it('コピー済みは日付つきで緑', () => {
    render(<IdDocumentBadge state={{ kind: 'copied', dateText: '2026/08/30' }} />);
    const el = screen.getByText('本人確認 ✓ 2026/08/30');
    // 緑（大王裁定 2026-09-20）。2026-09-17 の「済んだ印は中性へ」を、この札だけ上書きしている。
    // 中性へ戻す変更が入ったらここが赤くなる。
    expect(el.className).toContain('accent-green');
    expect(el.className).not.toContain('text-content-secondary');
  });

  it('日付が無ければ日付なしの文言（"{date}" を画面に出さない）', () => {
    render(<IdDocumentBadge state={{ kind: 'copied', dateText: '' }} />);
    expect(screen.getByText('本人確認 ✓')).toBeTruthy();
    expect(screen.queryByText(/\{date\}/)).toBeNull();
  });

  it('釦: onClick を渡した確認待ち（琥珀）は押せる釦になり、説明も付く', () => {
    const onClick = vi.fn();
    render(<IdDocumentBadge state={{ kind: 'unconfirmed' }} onClick={onClick} />);
    const btn = screen.getByRole('button', { name: '本人確認 要確認' });
    expect(btn.className).toContain('accent-amber');
    fireEvent.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('▾ 付きの札は PC で縦の余白を持たない（▾ の無い札から替わっても見出し行が伸びない・111）', () => {
    const { container } = render(<IdDocumentBadge state={{ kind: 'copied', dateText: '2026/08/30' }} onClick={() => {}} trailing={<i />} />);
    expect((container.firstElementChild as HTMLElement).className.split(/\s+/)).toContain('md:!py-0');
  });

  it('onClick が無ければ釦にしない（押しても何も起きない物を tab 順へ混ぜない）', () => {
    render(<IdDocumentBadge state={{ kind: 'copied', dateText: '2026/08/30' }} />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('本人確認 ✓ 2026/08/30')).toBeTruthy();
  });

  it('確認中は中立色（未コピーの顔をしない）', () => {
    render(<IdDocumentBadge state={{ kind: 'loading' }} />);
    const el = screen.getByText('本人確認 照会中…');
    expect(el.className).toContain('text-content-tertiary');
    expect(el.className).not.toContain('accent-amber');
  });

  it('手機の押下寸法 48px（`md:min-h-0` ではなく `max-md:` で足す）', () => {
    render(<IdDocumentBadge state={{ kind: 'unconfirmed' }} onClick={() => {}} />);
    const btn = screen.getByRole('button');
    expect(btn.className).toContain('max-md:min-h-touch');
    // `md:min-h-0` は呼び出し側の寸法指定を後勝ちで打ち消す（実測で 2 件事故った形）
    expect(btn.className).not.toContain('md:min-h-0');
  });

  it('呼び出し側の className を潰さない（伝票のロック中に押せるようにする指定が乗る）', () => {
    render(<IdDocumentBadge state={{ kind: 'unconfirmed' }} onClick={() => {}} className="pointer-events-auto" />);
    expect(screen.getByRole('button').className).toContain('pointer-events-auto');
  });

  it('言語を切り替えると文言も切り替わる（数字・日付は動かさない）', () => {
    useLayoutStore.setState({ locale: 'en-US' });
    render(<IdDocumentBadge state={{ kind: 'copied', dateText: '2026/08/30' }} />);
    expect(screen.getByText('ID checked ✓ 2026/08/30')).toBeTruthy();
  });
});
