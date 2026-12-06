// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../utils/counterSlotSfx', () => ({ slotSfx: new Proxy({}, { get: () => () => undefined }), unlockCounterSlotSfx: () => undefined }));
import { CounterSlotStage } from './CounterSlotStage';
import { resetSlotPlayedForTest, slotAlreadyPlayed } from '../../utils/counterSlot';
import { useLayoutStore } from '../../stores/useLayoutStore';

type Props = Parameters<typeof CounterSlotStage>[0];
const base = (over: Partial<Props> = {}): Props => ({
  sessionId: 's', initial: null, draw: vi.fn(async () => ({ tier: 'MID' as const, result: 'NONE' as const })), onUnavailable: vi.fn(),
  cueOn: () => true, onCue: vi.fn(), record: null, after: null, onBack: vi.fn(), onViewDetails: vi.fn(), onBusy: vi.fn(), pageCue: null, ...over,
});
const dev = () => screen.getByTestId('counter-slot-stage');
const flush = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

beforeEach(() => {
  vi.useFakeTimers();
  resetSlotPlayedForTest();
  useLayoutStore.getState().setLocale('ja-JP');
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('CounterSlotStage', () => {
  it('入ると看板で遊び方を言い、案内の声を拉杆の前に言う（拉杆後の go では言わない）', async () => {
    const p = base();
    render(<CounterSlotStage {...p} />);
    expect(dev().textContent).toContain('レバーを引いて運試し！');
    expect(p.onCue).toHaveBeenCalledTimes(1);
    expect(p.onCue).toHaveBeenCalledWith('slot_start');
    fireEvent.click(screen.getByTestId('counter-slot'));
    await flush(1000);
    expect(vi.mocked(p.onCue).mock.calls.filter(([c]) => c === 'slot_start')).toHaveLength(1);
  });

  it('🔴 確定の直後は頁の声（お礼）を案内で切らない', () => {
    const p = base({ after: { total: '¥1,000', drinkKey: null }, pageCue: 'p17_thanks' });
    render(<CounterSlotStage {...p} />);
    expect(p.onCue).not.toHaveBeenCalled();
  });

  it('🔴 機台のどこを押しても 1 回だけ抽く・二度押しても抽き直さない・印が付く', async () => {
    const p = base();
    render(<CounterSlotStage {...p} />);
    fireEvent.click(screen.getByTestId('counter-slot'));
    fireEvent.click(screen.getByTestId('counter-slot'));
    await flush(0);
    expect(p.draw).toHaveBeenCalledTimes(1);
    expect(slotAlreadyPlayed('s')).toBe(true);
    expect(dev().getAttribute('data-phase')).toBe('pull');
    await flush(600);
    expect(dev().getAttribute('data-phase')).toBe('spin');
    fireEvent.click(screen.getByTestId('counter-slot'));
    await flush(0);
    expect(p.draw).toHaveBeenCalledTimes(1);
  });

  it('🔴 回し始めに締め切りを言い、結果の声の後に null を言う', async () => {
    const onBusy = vi.fn();
    render(<CounterSlotStage {...base({ onBusy })} />);
    fireEvent.click(screen.getByTestId('counter-slot'));
    expect(typeof onBusy.mock.calls[0][0]).toBe('number');
    await flush(20000);
    expect(onBusy.mock.calls.at(-1)?.[0]).toBeNull();
    expect(dev().getAttribute('data-phase')).toBe('done');
  });

  it('🔴 通信に失敗したらレバーへ戻して言い直す（数えない）', async () => {
    const onBusy = vi.fn();
    const draw = vi.fn(async () => { throw new Error('net'); });
    render(<CounterSlotStage {...base({ draw, onBusy })} />);
    fireEvent.click(screen.getByTestId('counter-slot'));
    await flush(700);
    expect(dev().getAttribute('data-phase')).toBe('ready');
    expect(dev().textContent).toContain('いまの分は数えていません');
    expect(slotAlreadyPlayed('s')).toBe(false);
    expect(onBusy.mock.calls.at(-1)?.[0]).toBeNull();
    fireEvent.click(screen.getByTestId('counter-slot'));
    await flush(0);
    expect(draw).toHaveBeenCalledTimes(2);
  });

  it('🔴 設定が閉じられていたら機台を外す（営業を止めない）', async () => {
    const p = base({ draw: vi.fn(async () => null) });
    render(<CounterSlotStage {...p} />);
    fireEvent.click(screen.getByTestId('counter-slot'));
    await flush(0);
    expect(p.onUnavailable).toHaveBeenCalledTimes(1);
  });

  it('🔴 絵が読めなければ機台を外す', () => {
    const p = base();
    const { container } = render(<CounterSlotStage {...p} />);
    expect(container.ownerDocument.querySelector('.ss-hero')).not.toBeNull();
    fireEvent.error(container.ownerDocument.querySelector('.ss-hero') as Element);
    expect(p.onUnavailable).toHaveBeenCalledTimes(1);
  });

  it('🔴 もう抽いた客は結果で止まっていて、押しても回らない', async () => {
    const p = base({ initial: { tier: 'MID', result: 'NONE' } });
    render(<CounterSlotStage {...p} />);
    expect(dev().getAttribute('data-phase')).toBe('done');
    expect(p.onCue).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('counter-slot'));
    await flush(100);
    expect(p.draw).not.toHaveBeenCalled();
  });

  it('確定の前の細い帯は来店記録と入力中・確定の後は確認済みとお支払いと明細へ', () => {
    const rec = { visits: 12, kg: 3456.7, trucks: 9.5, fullTrucks: 9, partTruck: true, moreTrucks: false, badges: [], nextVisitBadgeIn: null };
    const p = base({ record: rec });
    const { rerender } = render(<CounterSlotStage {...p} />);
    const strip = () => document.querySelector('[data-part="strip"]')?.textContent ?? '';
    expect(strip()).toContain('今年 12 回目');
    expect(strip()).toContain('約 3,457 kg');
    expect(strip()).toContain('係員が入力しています');
    const onViewDetails = vi.fn();
    rerender(<CounterSlotStage {...p} after={{ total: '¥12,345', drinkKey: null }} onBack={null} onViewDetails={onViewDetails} />);
    expect(strip()).toContain('確認済み');
    expect(strip()).toContain('¥12,345');
    expect(screen.queryByTestId('counter-details-back')).toBeNull();
    fireEvent.click(screen.getByTestId('counter-slot-see-details'));
    expect(onViewDetails).toHaveBeenCalledTimes(1);
    rerender(<CounterSlotStage {...p} after={{ total: null, drinkKey: null }} onBack={null} onViewDetails={onViewDetails} />);
    expect(strip()).toContain('確認済み');
    expect(strip()).not.toContain('お支払い');
  });

  it('外れたら締め切りを取り消す', async () => {
    const onBusy = vi.fn();
    const { unmount } = render(<CounterSlotStage {...base({ onBusy })} />);
    fireEvent.click(screen.getByTestId('counter-slot'));
    await flush(0);
    unmount();
    expect(onBusy.mock.calls.at(-1)?.[0]).toBeNull();
  });
});
