// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';
import type { CounterSession } from '../../api/counter';
import { ORDER_SHORTCUT_EVENT } from '../../utils/orderShortcuts';

vi.mock('../../utils/arrivalChime', () => ({ playArrivalChime: () => 'played' }));
const toastFn = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast: toastFn }));

import PushDetailsButton from './PushDetailsButton';

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  toastFn.mockClear(); toastFn.error.mockClear();
});
afterEach(() => { cleanup(); });

const READY = { ready: true, reasonKey: null };
/** 送ってあり（後端が r1 を控えた）・客はまだ確定していない受付 */
const sentSession = (details: CounterSession['details'] = { rev: 'r1', total: 1000 }, patch: Partial<CounterSession> = {}) =>
  ({ id: 's1', status: 'IN_PROGRESS', step: 'DETAILS', details, ...patch } as CounterSession);
const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };

/**
 * 明細の撤回（大王 2026-11-25 問答卡「D 确认前随时撤回（推荐）」・D 稿 CgHQss8S ②③⑤）。
 * 「撤回」は送る釦の中の右端（外寸は同じ）・確認窓なし・押したら釦は「送る」へ戻る・快捷键は表のタブだけ。
 */
describe('送る釦の中の「撤回」', () => {
  it('送信済みの間は外寸 224×40 の 1 枚の中に主釦と「撤回」。押すと後端へ撤回し、釦は「送る」へ戻り 3 秒の知らせ', async () => {
    const onWithdraw = vi.fn(async () => ({ printed: false }));
    render(<PushDetailsButton session={sentSession()} gate={READY} revision="r1" onPush={vi.fn()} onWithdraw={onWithdraw} />);
    const split = screen.getByTestId('push-details-split');
    expect(split.className).toContain('h-10');
    expect(split.className).toContain('w-[224px]');
    expect(split.className).toContain('min-[1680px]:w-[264px]');
    expect(screen.getByTestId('push-details').getAttribute('data-emphasis')).toBe('sent');
    // 224 幅では回る輪を隠す（「撤回」と並ぶと字が切れる・D 稿 ③）
    expect(screen.getByTestId('push-details-icon-wide').className).toContain('hidden');
    fireEvent.click(screen.getByTestId('withdraw-details'));
    await flush();
    expect(onWithdraw).toHaveBeenCalledTimes(1);
    expect(toastFn).toHaveBeenCalledWith('明細を取り下げました。直したらもう一度送ってください', { duration: 3000 });
    // 後端の読み直しがまだ r1 を返していても「送信済み」と言わない
    expect(screen.queryByTestId('push-details-split')).toBeNull();
    expect(screen.getByTestId('push-details').getAttribute('data-emphasis')).toBe('ready');
    expect(screen.getByTestId('push-details').hasAttribute('disabled')).toBe(false);
  });

  it('刷った後の撤回は「紙は破棄」の知らせ', async () => {
    const onWithdraw = vi.fn(async () => ({ printed: true }));
    render(<PushDetailsButton session={sentSession()} gate={READY} revision="r1" onPush={vi.fn()} onWithdraw={onWithdraw} />);
    fireEvent.click(screen.getByTestId('withdraw-details'));
    await flush();
    expect(toastFn).toHaveBeenCalledWith('明細を取り下げました。先ほど印刷した紙は破棄してください', { duration: 3000 });
  });

  it('明細を直した後（橙）も撤回できる。主文は 224 幅「もう一度送る」・264 幅「明細変更・再送する」', () => {
    render(<PushDetailsButton session={sentSession()} gate={READY} revision="r2" onPush={vi.fn()} onWithdraw={vi.fn()} />);
    expect(screen.getByTestId('push-details').getAttribute('data-emphasis')).toBe('changed');
    expect(screen.getByTestId('withdraw-details').textContent).toBe('撤回');
    expect(screen.getByTestId('push-details-label').textContent).toBe('もう一度送る明細変更・再送する');
    expect(screen.getByTestId('push-details').hasAttribute('disabled')).toBe(false);
  });

  it('送った後に明細を送れない形へ直している最中（最後の行を消した等＝灰）でも撤回は出る。主釦は押せない（Codex #1871）', async () => {
    const onWithdraw = vi.fn(async () => ({ printed: false }));
    render(<PushDetailsButton session={sentSession()} gate={{ ready: false, reasonKey: null }} revision="r2" onPush={vi.fn()} onWithdraw={onWithdraw} />);
    expect(screen.getByTestId('push-details').getAttribute('data-emphasis')).toBe('blocked');
    expect(screen.getByTestId('push-details').hasAttribute('disabled')).toBe(true);
    expect(screen.getByTestId('push-details-split').className).toContain('w-[224px]');
    fireEvent.click(screen.getByTestId('withdraw-details'));
    await flush();
    expect(onWithdraw).toHaveBeenCalledTimes(1);
  });

  it('客が確定した版・まだ送っていない・撤回の口を渡さない画面では出さない', () => {
    const { rerender } = render(<PushDetailsButton session={sentSession({ rev: 'r1', total: 1000, confirmedRev: 'r1', confirmedTotal: 1000 }, { status: 'COMPLETED', detailsConfirmedAt: '2026-11-25T10:00:00' })}
      gate={READY} revision="r1" onPush={vi.fn()} onWithdraw={vi.fn()} />);
    expect(screen.queryByTestId('withdraw-details')).toBeNull();
    rerender(<PushDetailsButton session={sentSession({})} gate={READY} revision="r1" onPush={vi.fn()} onWithdraw={vi.fn()} />);
    expect(screen.queryByTestId('withdraw-details')).toBeNull();
    rerender(<PushDetailsButton session={sentSession()} gate={READY} revision="r1" onPush={vi.fn()} />);
    expect(screen.queryByTestId('withdraw-details')).toBeNull();
    expect(screen.getByTestId('push-details').getAttribute('data-emphasis')).toBe('sent');
  });

  it('別の PC が撤回した（後端 withdrawnRev）なら、この画面で送った印が残っていても「送る」へ戻る', async () => {
    const onPush = vi.fn(async () => {});
    const { rerender } = render(<PushDetailsButton session={sentSession({})} gate={READY} revision="r1" onPush={onPush} onWithdraw={vi.fn()} />);
    fireEvent.click(screen.getByTestId('push-details'));
    await flush();
    expect(screen.getByTestId('push-details').getAttribute('data-emphasis')).toBe('sent');
    rerender(<PushDetailsButton session={sentSession({ withdrawnRev: 'r1' })} gate={READY} revision="r1" onPush={onPush} onWithdraw={vi.fn()} />);
    expect(screen.getByTestId('push-details').getAttribute('data-emphasis')).toBe('ready');
  });

  it('撤回に失敗したら理由を出し、送信済みのまま', async () => {
    const onWithdraw = vi.fn(async () => { throw new Error('お客様はもう明細を確認しました'); });
    render(<PushDetailsButton session={sentSession()} gate={READY} revision="r1" onPush={vi.fn()} onWithdraw={onWithdraw} />);
    fireEvent.click(screen.getByTestId('withdraw-details'));
    await flush();
    expect(toastFn.error).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('push-details').getAttribute('data-emphasis')).toBe('sent');
  });

  it('快捷键「撤回」（裁定 234）は表のタブだけが受ける', async () => {
    const onWithdraw = vi.fn(async () => ({ printed: false }));
    const { rerender } = render(<PushDetailsButton session={sentSession()} gate={READY} revision="r1" onPush={vi.fn()} onWithdraw={onWithdraw} />);
    await act(async () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'withdrawDetails' })); });
    expect(onWithdraw).not.toHaveBeenCalled();
    rerender(<PushDetailsButton session={sentSession()} gate={READY} revision="r1" onPush={vi.fn()} onWithdraw={onWithdraw} active />);
    await act(async () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'counterGoneRestart' })); });
    expect(onWithdraw).not.toHaveBeenCalled();
    await act(async () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'withdrawDetails' })); });
    await flush();
    expect(onWithdraw).toHaveBeenCalledTimes(1);
  });
});
