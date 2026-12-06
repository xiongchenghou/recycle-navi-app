// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../i18n/useI18n', () => ({
  useI18n: () => ({ t: (key: string, p?: Record<string, unknown>) => (p ? `${key}|${Object.values(p).join('|')}` : key) }),
}));
import CashCalcBar, { type CashTileSubs } from './CashCalcBar';
import type { CashDailyFigures } from '../../utils/cashDaily';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const figures = (o: Partial<CashDailyFigures> = {}): CashDailyFigures => ({
  initTotal: 302200, topTotal: 50000, spent: 87720, expected: 264480, countedTotal: 264380, difference: -100, status: 'short', ...o,
});
const SUBS: CashTileSubs = {
  init: { kind: 'set', time: '08:12', by: '田中' },
  top: { kind: 'some', count: 2, time: '13:40', recKind: 'OUT' },
  spent: [{ key: 'count', n: 3, warn: false }, { key: 'suspects', n: 1, warn: true }],
  counted: 'done',
  diff: { kind: 'short' },
};
const text = (id: string) => (screen.getByTestId(id).textContent ?? '').replace(/\s+/g, ' ').trim();

function renderBar(o: Partial<Parameters<typeof CashCalcBar>[0]> = {}) {
  const onTile = vi.fn();
  const onSettle = vi.fn();
  const onJump = vi.fn();
  const onTopAction = vi.fn();
  render(<CashCalcBar figures={figures()} settled={false} onSettle={onSettle} onJump={onJump} onTile={onTile} onTopAction={onTopAction} subs={SUBS} {...o} />);
  return { onTile, onSettle, onJump, onTopAction };
}

/** jsdom に IntersectionObserver は無い。磁貼の列を見張る 1 本だけを捕まえて、こちらから「見えた／抜けた」を送る */
function stubObserver() {
  const seen: { cb: IntersectionObserverCallback; el: Element | null; disconnected: boolean } = { cb: () => undefined, el: null, disconnected: false };
  class FakeObserver {
    constructor(cb: IntersectionObserverCallback) { seen.cb = cb; }
    observe(el: Element) { seen.el = el; }
    disconnect() { seen.disconnected = true; }
    unobserve() { /* 使わない */ }
    takeRecords() { return []; }
  }
  vi.stubGlobal('IntersectionObserver', FakeObserver);
  const send = (isIntersecting: boolean, top: number) => act(() => {
    seen.cb([{ isIntersecting, boundingClientRect: { top }, rootBounds: { top: 0 } } as unknown as IntersectionObserverEntry], {} as IntersectionObserver);
  });
  return { seen, send };
}

describe('CashCalcBar v4: 算式の磁貼（大王 2026-10-20「照 v4 做」）', () => {
  it('①②③④ と差額の磁貼は押せる（①② は小窓・③④ と差額は塊へ。決めるのは tileAction）。＝ は計算の結果なので押せない', () => {
    const { onTile } = renderBar();
    for (const tile of ['init', 'top', 'spent', 'counted', 'diff'] as const) {
      const el = tile === 'diff' ? within(screen.getByTestId('calc-tile-diff')).getAllByRole('button')[0] : screen.getByTestId(`calc-tile-${tile}`);
      fireEvent.click(el);
      expect(onTile).toHaveBeenLastCalledWith(tile);
    }
    expect(onTile).toHaveBeenCalledTimes(5);
    expect(screen.getByTestId('calc-tile-expected').tagName).toBe('DIV');
    // 「あるはず」の中に押せる物は無い（面額の推算の入口は大王 2026-11-06 に撤去）
    expect(within(screen.getByTestId('calc-tile-expected')).queryByRole('button')).toBeNull();
    expect(screen.getByTestId('calc-tile-subtotal').tagName).toBe('DIV');
    expect(within(screen.getByTestId('calc-tile-subtotal')).queryByRole('button')).toBeNull();
  });

  it('🔴 ①＋② の小計（大王 2026-10-24）: ② と「−」の間に常に在る（v2 の日も・② が 0 でも ① と同額）。「あるはず」の中の小さい一行は無くなった', () => {
    renderBar({ figures: figures({ topTotal: 0, initTotal: 302200 }) });
    const ids = [...screen.getByTestId('cash-calc-bar').querySelectorAll('[data-testid^="calc-tile-"]')].map(e => (e as HTMLElement).dataset.testid);
    expect(ids.indexOf('calc-tile-subtotal')).toBe(ids.indexOf('calc-tile-top-box') + 2);   // top-box の中の calc-tile-top の次
    expect(ids.indexOf('calc-tile-subtotal')).toBeLessThan(ids.indexOf('calc-tile-spent'));
    expect(text('calc-subtotal')).toBe('cashDaily.bar.subtotal¥302,200');
    expect(within(screen.getByTestId('calc-tile-expected')).queryByTestId('calc-subtotal')).toBeNull();
    cleanup();
    renderBar({ v3: true });
    expect(text('calc-subtotal')).toBe('cashDaily.bar.subtotal¥352,200');
  });

  it('🔴 PR2: ② の磁貼の下に「＋入れる／−取り出す／⇄両替」。押すとその種類で小窓を開く合図（磁貼そのものの onTile は呼ばない）。退役の日は押せない', () => {
    const { onTile, onTopAction } = renderBar();
    const row = screen.getByTestId('calc-top-actions');
    expect(row.getAttribute('aria-label')).toBe('cashDaily.tile.top.actions');
    const acts = within(row).getAllByRole('button');
    expect(acts.map(b => b.dataset.testid)).toEqual(['calc-top-act-IN', 'calc-top-act-OUT', 'calc-top-act-EXCHANGE']);
    expect(acts.map(b => b.textContent)).toEqual(['cashDaily.b2rec.kind.IN', 'cashDaily.b2rec.kind.OUT', 'cashDaily.b2rec.kind.EXCHANGE']);
    expect(screen.getByTestId('calc-tile-top-box').contains(row)).toBe(true);           // ② の磁貼の枠の中
    expect(screen.getByTestId('calc-tile-top').contains(row)).toBe(false);              // 押せる磁貼の中に釦を入れ子にしない
    fireEvent.click(screen.getByTestId('calc-top-act-EXCHANGE'));
    expect(onTopAction).toHaveBeenLastCalledWith('EXCHANGE');
    fireEvent.click(screen.getByTestId('calc-top-act-IN'));
    expect(onTopAction).toHaveBeenLastCalledWith('IN');
    expect(onTile).not.toHaveBeenCalled();
    cleanup();
    renderBar({ topActionsDisabled: true });
    for (const b of within(screen.getByTestId('calc-top-actions')).getAllByRole('button')) expect((b as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId('calc-tile-top') as HTMLButtonElement).disabled).toBe(false);   // 見るのはいつでも
  });

  it('磁貼の下の一行は見出しと数字の外（calc-* は見出しと数字だけ）。③ の要確認は橙', () => {
    renderBar();
    expect(text('calc-spent')).toBe('cashDaily.bar.spent¥87,720');
    expect(text('calc-sub-init')).toBe('cashDaily.tile.init.set|08:12|田中');
    expect(text('calc-sub-top')).toBe('cashDaily.tile.top.some|2|13:40|cashDaily.b2rec.kind.OUT');
    expect(text('calc-sub-spent')).toBe('cashDaily.tile.spent.count|3cashDaily.tile.spent.sepcashDaily.tile.spent.suspects|1');
    const warn = within(screen.getByTestId('calc-sub-spent')).getByText('cashDaily.tile.spent.suspects|1', { exact: false });
    expect(warn.className).toContain('text-amber-700');
    expect(text('calc-sub-diff')).toBe('cashDaily.tile.diff.short');
  });

  it('② は取り出しが多い日だけ負号（絶対値で出さない）', () => {
    renderBar({ figures: figures({ topTotal: -5000 }) });
    expect(text('calc-top')).toBe('cashDaily.bar.top−¥5,000');
  });

  it('差額の色: 合っていれば緑・ずれていれば赤。④ を数える前は「—」の灰で、手がかりも数えない（−あるはずの全額は差額ではない）', () => {
    renderBar();
    expect(screen.getByTestId('calc-tile-diff').dataset.tone).toBe('bad');
    expect(text('calc-diff')).toBe('cashDaily.tile.diff.label−¥100');
    expect(text('calc-info-badge')).toBe('1');
    cleanup();
    renderBar({ figures: figures({ countedTotal: 264480, difference: 0, status: 'balanced' }) });
    expect(screen.getByTestId('calc-tile-diff').dataset.tone).toBe('ok');
    cleanup();
    renderBar({ figures: figures({ countedTotal: 0, difference: -264480 }), subs: { ...SUBS, counted: 'notYet', diff: { kind: 'wait' } } });
    expect(screen.getByTestId('calc-tile-diff').dataset.tone).toBe('wait');
    expect(text('calc-diff')).toBe('cashDaily.tile.diff.label—');
    expect(text('calc-counted')).toBe('④ cashDaily.bar.counted—');
    expect(screen.getByTestId('calc-diff').dataset.status).toBe('short');   // 後端と同じ status はそのまま
    expect(screen.queryByTestId('calc-info-badge')).toBeNull();
  });

  it('🔴 #1009: 「ⓘ 説明」の弾出はボタンではなく磁貼の区画に揃う（位置の基準＝区画）。外を押すと閉じ、「決算する」は先に閉じてから', () => {
    const { onSettle } = renderBar();
    fireEvent.click(screen.getByTestId('calc-info'));
    const pop = screen.getByTestId('calc-info-pop');
    const section = screen.getByTestId('cash-calc-bar');
    // 弾出から上へ辿って最初の relative が区画（間の磁貼・ボタンは位置の基準にならない）
    let anchor = pop.parentElement;
    while (anchor && !anchor.className.split(/\s+/).includes('relative')) anchor = anchor.parentElement;
    expect(anchor).toBe(section);
    expect(pop.className).toContain('right-0');
    fireEvent.mouseDown(document.body);
    expect(screen.queryByTestId('calc-info-pop')).toBeNull();
    fireEvent.click(screen.getByTestId('calc-info'));
    fireEvent.click(screen.getByTestId('calc-settle'));
    expect(screen.queryByTestId('calc-info-pop')).toBeNull();
    expect(onSettle).toHaveBeenCalledTimes(1);
  });

  it('IntersectionObserver が無い環境では細い算式条を出さない（磁貼だけ）', () => {
    renderBar();
    expect(screen.queryByTestId('calc-mbar')).toBeNull();
  });

  it('下へ送って磁貼が上へ抜けきったときだけ 44px の細い算式条。数字・差額・「決算する」が並び、押すと説明を閉じてから決算', () => {
    const { seen, send } = stubObserver();
    const { onSettle } = renderBar({ v3: true });
    expect(seen.el).toBe(screen.getByTestId('cash-calc-bar'));
    expect(screen.queryByTestId('calc-mbar')).toBeNull();
    send(false, -400);
    const bar = screen.getByTestId('calc-mbar');
    // 狭い画面でも 1 行・高さ 44px 固定（折り返すと h-0 の枠からはみ出して下の表を覆う・#1020 Codex P2）
    expect(bar.className).toContain('h-[44px]');
    expect(bar.className).toContain('flex-nowrap');
    expect(bar.className).toContain('overflow-x-auto');
    expect(bar.className).not.toMatch(/(^|\s)flex-wrap(\s|$)/);
    const s = (bar.textContent ?? '').replace(/\s+/g, ' ');
    expect(s).toContain('① ¥302,200');
    expect(s).toContain('＋ ② ¥50,000');
    expect(s).toContain('− ③ ¥87,720');
    expect(s).toContain('＝ cashDaily.mbar.expected ¥264,480');
    expect(s).toContain('④ ¥264,380');
    expect(s).toContain('cashDaily.bar.diff −¥100');
    fireEvent.click(screen.getByTestId('calc-info'));
    fireEvent.click(screen.getByTestId('calc-mbar-settle'));
    expect(onSettle).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('calc-info-pop')).toBeNull();
    send(true, -10);                                        // 戻って磁貼が見えたら消える
    expect(screen.queryByTestId('calc-mbar')).toBeNull();
    send(false, 900);                                       // まだ下にある（上へ抜けていない）間も出さない
    expect(screen.queryByTestId('calc-mbar')).toBeNull();
  });

  it('細い算式条の「決算する」も止める理由があれば押せない・決算済みは「決算済み」', () => {
    const { send } = stubObserver();
    renderBar({ settled: true });
    send(false, -400);
    const b = screen.getByTestId('calc-mbar-settle') as HTMLButtonElement;
    expect(b.disabled).toBe(true);
    expect(b.textContent).toBe('cashDaily.bar.settled');
    cleanup();
    const again = stubObserver();
    renderBar({ settleBlockedNote: '後端が未稼働' });
    again.send(false, -400);
    expect((screen.getByTestId('calc-mbar-settle') as HTMLButtonElement).disabled).toBe(true);
  });
});
