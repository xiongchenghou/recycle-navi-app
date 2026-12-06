// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';
import type { CounterSession } from '../../api/counter';

const chime = vi.fn(() => 'played');
vi.mock('../../utils/arrivalChime', () => ({ playArrivalChime: () => chime() }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

import PushDetailsButton, { SavedDetailsReceiptBadge } from './PushDetailsButton';

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  vi.useFakeTimers({ shouldAdvanceTime: false });
  vi.setSystemTime(new Date('2026-09-27T10:00:00+09:00'));
  chime.mockClear();
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

const running = (patch: Partial<CounterSession> = {}): CounterSession =>
  ({ id: 's1', status: 'IN_PROGRESS', step: 'DETAILS', ...patch } as CounterSession);
const READY = { ready: true, reasonKey: null };
const btn = () => screen.getByTestId('push-details');
const label = () => screen.getByTestId('push-details-label');
const chip = () => screen.getByTestId('push-details-chip');
const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };

/**
 * 「明細を iPad へ送る」—— 品目明細の行の右端（大王 2026-09-27 問答卡）。
 * Q-20260926-21 の見せ方（塗り・15 秒で光の輪と待ち時間・チン 1 回）は受付条から移したまま。
 */
describe('「明細を iPad へ送る」の見せ方', () => {
  it('送れる → 塗りの青・15 秒待たせたら光の輪と待ち時間・チンは 1 回だけ', async () => {
    render(<PushDetailsButton session={running()} gate={READY} revision="r1" onPush={vi.fn()} />);
    expect(btn().getAttribute('data-emphasis')).toBe('ready');
    expect(btn().className).toContain('bg-[#0071e3]');
    await act(async () => { vi.advanceTimersByTime(14_000); });
    expect(btn().getAttribute('data-emphasis')).toBe('ready');
    expect(chime).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(11_000); });
    expect(btn().getAttribute('data-emphasis')).toBe('waiting');
    expect(btn().className).toContain('counter-push-waiting');
    expect(label().textContent).toBe('iPadへ送る');
    expect(chip().textContent).toMatch(/^待ち 0:2[45]$/);
    expect(btn().getAttribute('title')).toMatch(/お客様が待っています 0:2[45]/);
    await act(async () => { vi.advanceTimersByTime(10_000); });
    expect(chime).toHaveBeenCalledTimes(1);
  });

  it('🔴 送ったら押せない「✓ 送信済み」・明細を直したら橙の「もう一度送る」', async () => {
    const onPush = vi.fn(async () => {});
    const { rerender } = render(<PushDetailsButton session={running()} gate={READY} revision="r1" onPush={onPush} />);
    fireEvent.click(btn());
    await flush();
    expect(onPush).toHaveBeenCalledTimes(1);
    expect(btn().getAttribute('data-emphasis')).toBe('sent');
    expect(label().textContent).toBe('送信済み・確認待ち');
    expect(screen.queryByTestId('push-details-chip')).toBeNull();
    expect(btn().querySelector('svg')?.getAttribute('data-icon')).toBe('pending');
    expect(btn().querySelector('svg')?.getAttribute('class')).toContain('animate-spin');
    expect((btn() as HTMLButtonElement).disabled).toBe(true);
    rerender(<PushDetailsButton session={running()} gate={READY} revision="r2" onPush={onPush} />);
    expect(btn().getAttribute('data-emphasis')).toBe('changed');
    expect(btn().className).toContain('bg-[#e8620c]');
    expect(label().textContent).toBe('明細変更・もう一度送る');
    expect(screen.queryByTestId('push-details-chip')).toBeNull();
    expect((btn() as HTMLButtonElement).disabled).toBe(false);
  });

  it('🔴 「送信済み」は後端の details.rev を読む（読み直し・別の PC でも失わない）', () => {
    const { rerender } = render(
      <PushDetailsButton session={running({ details: { rev: 'r1' } })} gate={READY} revision="r1" onPush={vi.fn()} />);
    expect(btn().getAttribute('data-emphasis')).toBe('sent');
    rerender(<PushDetailsButton session={running({ details: { rev: 'r1' } })} gate={READY} revision="r9" onPush={vi.fn()} />);
    expect(btn().getAttribute('data-emphasis')).toBe('changed');
  });

  it('送れないときは灰色＋隣に理由（黙らない）', () => {
    render(<PushDetailsButton session={running()} gate={{ ready: false, reasonKey: 'counterStrip.pushGate.noItems' }}
      revision="r1" onPush={vi.fn()} />);
    expect((btn() as HTMLButtonElement).disabled).toBe(true);
    expect(label().textContent).toBe('品名と金額のある行が要ります');
    expect(label().closest('button')).toBe(btn());
  });

  it('客の明細確認が届いたら緑の確認済みを保持し、編集後は旧確認を表示しない', () => {
    const confirmed = running({ status: 'COMPLETED', step: 'DONE', detailsConfirmedAt: '2026-09-27T10:00:01',
      details: { rev: 'r1', total: 90000, confirmedRev: 'r1', confirmedTotal: 90000 } });
    const { rerender, unmount } = render(<PushDetailsButton session={running({ details: { rev: 'r1' } })}
      gate={READY} revision="r1" onPush={vi.fn()} />);
    expect(btn().getAttribute('data-emphasis')).toBe('sent');
    rerender(<PushDetailsButton session={confirmed} gate={READY} revision="r1" onPush={vi.fn()} />);
    expect(btn().getAttribute('data-emphasis')).toBe('confirmed');
    expect(label().textContent).toBe('お客様確認済み');
    expect(btn().className).toContain('bg-[#e7f4ea]');
    // 2026-10-25: 時刻は同じ行の後ろに数字だけ（「確認済み」を二度言わない）。印刷の指示は書かない（結算条 utils/printCue の役目）
    expect(chip().textContent).toBe('10:00');
    expect(btn().textContent).not.toContain('印刷');
    expect((btn() as HTMLButtonElement).disabled).toBe(true);
    rerender(<PushDetailsButton session={confirmed} gate={READY} revision="r2" onPush={vi.fn()} />);
    expect(btn().getAttribute('data-emphasis')).toBe('changed');
    expect(screen.queryByText('お客様確認済み')).toBeNull();
    unmount();
    render(<PushDetailsButton session={confirmed} gate={READY} revision="r1" onPush={vi.fn()} />);
    expect(btn().getAttribute('data-emphasis')).toBe('confirmed');
  });

  it.each([
    { detailsConfirmedAt: undefined },
    { details: { rev: 'r1', total: 90000, confirmedRev: 'r0', confirmedTotal: 90000 } },
    { details: { rev: 'r1', total: 90000, confirmedRev: 'r1', confirmedTotal: 80000 } },
    { status: 'IN_PROGRESS' as const, step: 'DETAILS' as const },
  ])('未確認・口頭確認・旧版・再確認中を客の確認済みと誤表示しない: %j', patch => {
    render(<PushDetailsButton session={running({ status: 'COMPLETED', step: 'DONE',
      detailsConfirmedAt: '2026-09-27T10:00:01',
      details: { rev: 'r1', total: 90000, confirmedRev: 'r1', confirmedTotal: 90000 }, ...patch })}
      gate={READY} revision="r1" onPush={vi.fn()} />);
    expect(btn().getAttribute('data-emphasis')).toBe('sent');
    expect(screen.queryByText('お客様確認済み')).toBeNull();
  });

  it('🔴 最高指示 111: 6 つの状態は外の大きさが同じ（40px・224/264px 固定）で、文は釦の中・隣に何も出さない（草稿 R1B8f5b41j1aBAyzCwEsTY）', async () => {
    // 大きさを決める class だけを取り出して比べる（jsdom は寸法を測れないため）。色・字・光の輪は状態で替わってよい
    const SIZE = /^(?:min-\[1680px\]:)?(?:h-|w-|min-w|max-w|p[xy]?-|border(?:-\d|$)|rounded|leading|flex$|flex-col|text-)|^!?text-\[|^!?text-(?:xs|sm|base|lg)$/;
    const sizeOf = () => btn().className.split(/\s+/).filter(c => SIZE.test(c) && !/^text-(?:white|\[#)/.test(c)).sort().join(' ');
    const seen = new Map<string, string>();
    const take = () => {
      const slot = screen.getByTestId('push-details-slot');
      expect(slot.children).toHaveLength(1);          // 釦の外に文の欄・飾りを出さない
      expect(slot.firstElementChild).toBe(btn());
      seen.set(btn().getAttribute('data-emphasis')!, sizeOf());
    };
    const { rerender } = render(<PushDetailsButton session={running()} gate={{ ready: false, reasonKey: 'counterStrip.pushGate.noItems' }}
      revision="r1" onPush={vi.fn()} />);
    take();
    rerender(<PushDetailsButton session={running()} gate={READY} revision="r1" onPush={vi.fn()} />);
    take();
    await act(async () => { vi.advanceTimersByTime(16_000); });
    take();
    rerender(<PushDetailsButton session={running({ details: { rev: 'r1' } })} gate={READY} revision="r1" onPush={vi.fn()} />);
    take();
    rerender(<PushDetailsButton session={running({ details: { rev: 'r1' } })} gate={READY} revision="r2" onPush={vi.fn()} />);
    take();
    rerender(<PushDetailsButton session={running({ status: 'COMPLETED', step: 'DONE', detailsConfirmedAt: '2026-09-27T10:00:01',
      details: { rev: 'r1', total: 1, confirmedRev: 'r1', confirmedTotal: 1 } })} gate={READY} revision="r1" onPush={vi.fn()} />);
    take();
    expect([...seen.keys()].sort()).toEqual(['blocked', 'changed', 'confirmed', 'ready', 'sent', 'waiting']);
    // 受付が終わった後の札（saved-details-receipt）も同じ外寸 —— 終わった瞬間に縮んで隣を動かさない（総司令 10-24）
    const badgeSize = (el: Element) => el.className.split(/\s+/).filter(c => SIZE.test(c) && !/^text-(?:white|\[#)/.test(c)).sort().join(' ');
    for (const confirmed of [true, false]) {
      const { container, unmount } = render(<SavedDetailsReceiptBadge receipt={{ detailsConfirmedAt: '2026-09-27T10:00:01' }} confirmed={confirmed} />);
      const badge = container.querySelector('[data-testid="saved-details-receipt"]')!;
      seen.set(`saved-${badge.getAttribute('data-emphasis')}`, badgeSize(badge));
      unmount();
    }
    expect(seen.size).toBe(8);
    const sizes = new Set(seen.values());
    expect(sizes.size).toBe(1);
    const [only] = sizes;
    expect(only.split(' ')).toEqual(expect.arrayContaining(['h-10', 'w-[224px]', 'min-[1680px]:w-[264px]', 'border-2']));
  });

  it('🔴 10-25 大王「恶心之极」: 釦の中は 1 行だけ（縦に積まない・小さな 2 段目を作らない）', async () => {
    const check = () => {
      const el = screen.queryByTestId('push-details') ?? screen.getByTestId('saved-details-receipt');
      expect(el.className.split(/\s+/)).not.toContain('flex-col');
      expect(el.querySelector('[data-testid="push-details-note"]')).toBeNull();
      expect(el.querySelector('[data-testid="push-details-row"]')).not.toBeNull();
      expect(el.children).toHaveLength(1);
    };
    const { rerender } = render(<PushDetailsButton session={running()} gate={{ ready: false, reasonKey: 'counterStrip.pushGate.noItems' }} revision="r1" onPush={vi.fn()} />);
    check();
    rerender(<PushDetailsButton session={running()} gate={READY} revision="r1" onPush={vi.fn()} />);
    check();
    await act(async () => { vi.advanceTimersByTime(16_000); });
    check();
    rerender(<PushDetailsButton session={running({ details: { rev: 'r1' } })} gate={READY} revision="r1" onPush={vi.fn()} />);
    check();
    rerender(<PushDetailsButton session={running({ details: { rev: 'r1' } })} gate={READY} revision="r2" onPush={vi.fn()} />);
    check();
    rerender(<PushDetailsButton session={running({ status: 'COMPLETED', step: 'DONE', detailsConfirmedAt: '2026-09-27T10:00:01',
      details: { rev: 'r1', total: 1, confirmedRev: 'r1', confirmedTotal: 1 } })} gate={READY} revision="r1" onPush={vi.fn()} />);
    check();
  });

  it('絵は SVG（emoji の字幅に頼らない）・状態で絵が替わる', async () => {
    const { rerender } = render(<PushDetailsButton session={running()} gate={READY} revision="r1" onPush={vi.fn()} />);
    expect(btn().querySelector('svg')?.getAttribute('data-icon')).toBe('send');
    expect(btn().textContent).not.toMatch(/📲|✓|↻/u);
    rerender(<PushDetailsButton session={running({ details: { rev: 'r1' } })} gate={READY} revision="r1" onPush={vi.fn()} />);
    expect(btn().querySelector('svg')?.getAttribute('data-icon')).toBe('pending');
    rerender(<PushDetailsButton session={running({ details: { rev: 'r1' } })} gate={READY} revision="r2" onPush={vi.fn()} />);
    expect(btn().querySelector('svg')?.getAttribute('data-icon')).toBe('resend');
  });

  it('受付がまだ読めていない・終わった受付では出さない', () => {
    const { rerender } = render(<PushDetailsButton session={null} gate={READY} revision="r1" onPush={vi.fn()} />);
    expect(screen.queryByTestId('push-details')).toBeNull();
    rerender(<PushDetailsButton session={running({ status: 'CANCELLED' })} gate={READY} revision="r1" onPush={vi.fn()} />);
    expect(screen.queryByTestId('push-details')).toBeNull();
  });

  it('後ろの札: 送れるときは無し・確認後は時刻（準備中は保存の文が主文）・印刷の指示はどの状態にも出さない', () => {
    const { rerender } = render(<PushDetailsButton session={running()} gate={READY} revision="r1" onPush={vi.fn()} />);
    expect(screen.queryByTestId('push-details-chip')).toBeNull();
    const confirmed = running({ status: 'COMPLETED', step: 'DONE', detailsConfirmedAt: '2026-09-27T09:58:30',
      details: { rev: 'r1', total: 9, confirmedRev: 'r1', confirmedTotal: 9 } });
    rerender(<PushDetailsButton session={confirmed} gate={READY} revision="r1" onPush={vi.fn()} preparingPrint />);
    expect(label().textContent).toBe('伝票保存・署名の関連付けを確認中');
    expect(btn().querySelector('svg')?.getAttribute('data-icon')).toBe('pending');
    expect(screen.queryByTestId('push-details-chip')).toBeNull();
    rerender(<PushDetailsButton session={confirmed} gate={READY} revision="r1" onPush={vi.fn()} />);
    expect(chip().textContent).toBe('09:58');
    expect(btn().getAttribute('title')).not.toContain('印刷');
  });

  it('受付が終わった後の札: 確認済みは時刻・変わったら橙の「もう一度送る」と同じ顔', () => {
    const { rerender } = render(<SavedDetailsReceiptBadge receipt={{ detailsConfirmedAt: '2026-09-27T10:05:00' }} confirmed />);
    const badge = () => screen.getByTestId('saved-details-receipt');
    expect(badge().getAttribute('data-emphasis')).toBe('confirmed');
    expect(badge().className).toContain('bg-[#e7f4ea]');
    expect(label().textContent).toBe('お客様確認済み');
    expect(chip().textContent).toBe('10:05');
    expect(badge().querySelector('svg')?.getAttribute('data-icon')).toBe('check');
    rerender(<SavedDetailsReceiptBadge receipt={{ detailsConfirmedAt: '2026-09-27T10:05:00' }} confirmed={false} />);
    expect(badge().className).toContain('bg-[#e8620c]');
    expect(label().textContent).toBe('明細変更・もう一度送る');
    expect(screen.queryByTestId('push-details-chip')).toBeNull();
  });
});
