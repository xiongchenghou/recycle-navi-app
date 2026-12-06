// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { SlipTabState } from '../types';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { ledgerConfirmedSignature, summarizeDailyTotals } from '../utils/dailyLedgerChip';
import newSlipSrc from '../pages/NewSlip.tsx?raw';
import { codeOnly } from '../utils/testing/sourceGuards';

const getTotals = vi.hoisted(() => vi.fn());
vi.mock('../api/cashManagement', () => ({ cashApi: { getLedgerDailyTotals: getTotals } }));
import DailyLedgerChip from './DailyLedgerChip';
import orderTabsCss from '../styles/order-tabs.css?raw';
import { CLOSE_DELAY_MS } from '../hooks/useHoverPopover';

const emptyTab = useSlipTabStore.getState().tabs[0];
const tab = (id: string, patch: Partial<SlipTabState> = {}): SlipTabState => ({ ...emptyTab, id, ...patch });
const ROW = { date: '2026-09-27', count: 12, cashOut: 1104300, nonCashOut: 180000 };

beforeEach(() => {
  vi.useFakeTimers();
  const saved = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v),
    removeItem: (k: string) => saved.delete(k), clear: () => saved.clear(),
  });
  useLayoutStore.setState({ locale: 'ja-JP', theme: 'light', resolvedTheme: 'light' });
  getTotals.mockReset();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

async function mount(tabs: SlipTabState[] = [tab('a')]) {
  const view = render(<MemoryRouter><DailyLedgerChip tabs={tabs} /></MemoryRouter>);
  await act(async () => { await Promise.resolve(); });
  return view;
}

describe('本日の出納帳（Q-20260927-04・大王 09-27: 標签栏の右・金額はふだん隠す）', () => {
  it('日合計をまとめる／行が無ければ 0 件', () => {
    expect(summarizeDailyTotals([ROW])).toEqual({ count: 12, cash: 1104300, nonCash: 180000, total: 1284300 });
    expect(summarizeDailyTotals([])).toEqual({ count: 0, cash: 0, nonCash: 0, total: 0 });
  });

  it('🔴 金額はふだん「¥ ･･･」・件数は出す／乗せると金額と内訳・離れると隠す', async () => {
    getTotals.mockResolvedValue({ data: [ROW] });
    const { container } = await mount();
    const chip = container.querySelector('.daily-ledger-chip')!;
    expect(screen.getByTestId('daily-ledger-amount').textContent).toBe('¥ ･･･');
    expect(chip.textContent).toContain('12 件');
    expect(chip.textContent).not.toContain('1,284,300');
    fireEvent.mouseEnter(chip);
    expect(screen.getByTestId('daily-ledger-amount').textContent).toBe('¥1,284,300');
    expect(chip.textContent).toContain('¥1,104,300');
    expect(chip.textContent).toContain('¥180,000');
    fireEvent.mouseLeave(chip);
    act(() => { vi.advanceTimersByTime(CLOSE_DELAY_MS + 20); });
    expect(screen.getByTestId('daily-ledger-amount').textContent).toBe('¥ ･･･');
    expect(chip.textContent).not.toContain('1,104,300');
  });

  it('🔴 乗せて開いた状態でクリックしても閉じない（旧: onClick が切替で「乗せた→押した」で閉じた・大王 10-06）', async () => {
    getTotals.mockResolvedValue({ data: [ROW] });
    const { container } = await mount();
    const chip = container.querySelector('.daily-ledger-chip')!;
    fireEvent.mouseEnter(chip);
    fireEvent.click(screen.getByTestId('daily-ledger-chip'));
    expect(chip.textContent).toContain('¥1,104,300');
    // クリックで固定されたので、マウスが離れても開いたまま（内訳を読み・リンクを押せる）
    fireEvent.mouseLeave(chip);
    act(() => { vi.advanceTimersByTime(CLOSE_DELAY_MS * 5); });
    expect(chip.textContent).toContain('¥1,104,300');
  });

  it('🔴 札へ向かう途中の隙間（離れて→すぐ入り直す）で閉じない', async () => {
    getTotals.mockResolvedValue({ data: [ROW] });
    const { container } = await mount();
    const chip = container.querySelector('.daily-ledger-chip')!;
    fireEvent.mouseEnter(chip);
    fireEvent.mouseLeave(chip); // 面から出て、札へ入るまでの数 px
    act(() => { vi.advanceTimersByTime(CLOSE_DELAY_MS - 60); });
    // 猶予の間はまだ開いている（入り直す前に判定する。即閉じに変えるとここで赤になる）
    expect(chip.textContent).toContain('¥1,104,300');
    fireEvent.mouseEnter(chip);
    act(() => { vi.advanceTimersByTime(CLOSE_DELAY_MS * 5); });
    expect(chip.textContent).toContain('¥1,104,300');
  });

  it('固定は Esc・外側のクリック・もう一度の押下で閉じる', async () => {
    getTotals.mockResolvedValue({ data: [ROW] });
    const { container } = await mount();
    const chip = container.querySelector('.daily-ledger-chip')!;
    const face = screen.getByTestId('daily-ledger-chip');
    const pin = () => { fireEvent.mouseEnter(chip); fireEvent.click(face); fireEvent.mouseLeave(chip); act(() => { vi.advanceTimersByTime(CLOSE_DELAY_MS * 2); }); };
    pin(); expect(chip.textContent).toContain('¥1,104,300');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(chip.textContent).not.toContain('¥1,104,300');
    pin(); fireEvent.mouseDown(document.body);
    expect(chip.textContent).not.toContain('¥1,104,300');
    pin(); fireEvent.click(face);
    expect(chip.textContent).not.toContain('¥1,104,300');
  });

  it('内側（札のリンク）のクリックでは外側扱いにならない', async () => {
    getTotals.mockResolvedValue({ data: [ROW] });
    const { container } = await mount();
    const chip = container.querySelector('.daily-ledger-chip')!;
    fireEvent.mouseEnter(chip); fireEvent.click(screen.getByTestId('daily-ledger-chip'));
    fireEvent.mouseDown(chip.querySelector('.daily-ledger-chip__pop a')!);
    expect(chip.textContent).toContain('¥1,104,300');
  });

  it('🔴 札は面の真下に隙間なく付く（top: calc(100% + 4px) の空白は「マウスが札へ着く前に閉じる」原因）', () => {
    const rule = orderTabsCss.match(/\.daily-ledger-chip__pop\s*\{[^}]*\}/)![0];
    expect(rule).toMatch(/top:\s*100%/);
    expect(rule).not.toMatch(/calc\(100%\s*\+/);
    // 見た目の間隔は、札の一部として hover 判定に入る透明の橋で作る
    expect(orderTabsCss).toMatch(/\.daily-ledger-chip__pop::before\s*\{[^}]*content:\s*''/);
  });

  it('鍵盤の焦点でも出る', async () => {
    getTotals.mockResolvedValue({ data: [ROW] });
    await mount();
    fireEvent.focus(screen.getByTestId('daily-ledger-chip'));
    expect(screen.getByTestId('daily-ledger-amount').textContent).toBe('¥1,284,300');
  });

  it('取れなければ「—」（0 と出さない）', async () => {
    getTotals.mockRejectedValue(new Error('offline'));
    const { container } = await mount();
    expect(container.querySelector('.daily-ledger-chip')!.textContent).toContain('—');
    expect(screen.queryByTestId('daily-ledger-amount')).toBeNull();
  });

  it('タブが記入済になったら取り直す（1 分を待たない）', async () => {
    getTotals.mockResolvedValue({ data: [ROW] });
    const view = await mount([tab('a', { slipStatus: 'PRINTED', savedSlipId: 7 })]);
    expect(getTotals).toHaveBeenCalledTimes(1);
    view.rerender(<MemoryRouter><DailyLedgerChip tabs={[tab('a', { slipStatus: 'LEDGER_CONFIRMED', savedSlipId: 7 })]} /></MemoryRouter>);
    await act(async () => { await Promise.resolve(); });
    expect(getTotals).toHaveBeenCalledTimes(2);
    expect(ledgerConfirmedSignature([tab('x', { slipStatus: 'LEDGER_CONFIRMED', savedSlipId: 9 }), tab('y', { slipStatus: 'LEDGER_CONFIRMED', savedSlipId: 3 })])).toBe('3,9');
  });

  it('開単頁がタブバーへ渡している', () => {
    // 2026-10-06 から同じ槽に「現金補充」の札も並ぶ（<>…</> で包む）。出納帳の札が槽に在ることだけを見る
    expect(codeOnly(newSlipSrc)).toMatch(/ledgerChip=\{<(?:>|DailyLedgerChip)[^]*?<DailyLedgerChip tabs=\{tabs\} \/>/);
  });
});
