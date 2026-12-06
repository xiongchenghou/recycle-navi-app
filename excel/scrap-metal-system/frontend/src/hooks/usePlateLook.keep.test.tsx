// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  available: vi.fn(async () => true),
  start: vi.fn(),
  get: vi.fn(),
  stop: vi.fn(),
  image: vi.fn(() => new Promise(() => {})),
}));
vi.mock('../api/plateLook', () => ({ plateLookApi: api }));
import { PLATE_LOOK_POLL_MS, resetKeptPlateLooks, resetPlateLookAvailability, usePlateLook } from './usePlateLook';
import { forgetPlateLook } from '../utils/plateLookKept';

/**
 * 大王 2026-12-05「按F8或看车牌后，如果按别的标签再切回来，原本被识别到的车牌信息就消失了，车如果动了，就再也找不回来了」。
 * 隠しても・開単頁が描き直されても、同じタブなら最後の答えが戻る。消すのは人が ✕・填入・押し直したときだけ。番号は架空。
 */
const FULL = { id: 'a1', state: 'FULL' as const, plateNo: '1234', region: '湘南', classNo: '330', kana: 'す', cameras: [] };
const READING = { id: 'a1', state: 'READING' as const, cameras: [] };

beforeEach(() => {
  vi.useFakeTimers();
  resetKeptPlateLooks();
  resetPlateLookAvailability();
  Object.values(api).forEach((f) => f.mockClear());
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

async function flush() { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); }

describe('看车牌の答えをタブごとに残す', () => {
  it('🔴 隠して戻すと同じ答えが出る（捨てない・撮り直さない）', async () => {
    api.start.mockResolvedValue(FULL);
    const { result } = renderHook(() => usePlateLook(null, 'tab-1'));
    act(() => result.current.start());
    await flush();
    expect(result.current.look?.plateNo).toBe('1234');
    act(() => result.current.hide());
    expect(result.current.open, '後ろの伝票では見せない').toBe(false);
    act(() => result.current.restore());
    expect(result.current.open).toBe(true);
    expect(result.current.look?.plateNo).toBe('1234');
    expect(api.start).toHaveBeenCalledTimes(1);
    expect(api.stop, '隠しても読みを止めない').not.toHaveBeenCalled();
  });

  it('🔴 開単頁が描き直されても（別の画面から戻った）同じタブなら答えが戻る・別のタブには出ない', async () => {
    api.start.mockResolvedValue(FULL);
    const first = renderHook(() => usePlateLook(null, 'tab-1'));
    act(() => first.result.current.start());
    await flush();
    first.unmount();
    const again = renderHook(() => usePlateLook(null, 'tab-1'));
    act(() => again.result.current.restore());
    expect(again.result.current.open).toBe(true);
    expect(again.result.current.look?.plateNo).toBe('1234');
    const other = renderHook(() => usePlateLook(null, 'tab-2'));
    act(() => other.result.current.restore());
    expect(other.result.current.open).toBe(false);
    expect(other.result.current.look).toBeNull();
  });

  it('✕・填入（close）の後は戻さない', async () => {
    api.start.mockResolvedValue(FULL);
    const first = renderHook(() => usePlateLook(null, 'tab-1'));
    act(() => first.result.current.start());
    await flush();
    act(() => first.result.current.close());
    first.unmount();
    const again = renderHook(() => usePlateLook(null, 'tab-1'));
    act(() => again.result.current.restore());
    expect(again.result.current.open).toBe(false);
    expect(again.result.current.look).toBeNull();
  });

  it('読んでいる途中で隠しても、聞き直して答えまで行き、それを残す。後端が忘れた回（404）は聞き直しを止め最後の答えを残す', async () => {
    api.start.mockResolvedValue(READING);
    api.get.mockResolvedValue(FULL);
    const { result } = renderHook(() => usePlateLook(null, 'tab-1'));
    act(() => result.current.start());
    await flush();
    act(() => result.current.hide());
    await act(async () => { vi.advanceTimersByTime(PLATE_LOOK_POLL_MS); });
    await flush();
    expect(result.current.look?.state, '隠している間も聞き直して終わりの答えを取る（後端は約 5 分で忘れる・Codex #1933）').toBe('FULL');
    expect(result.current.open).toBe(false);
    await act(async () => { vi.advanceTimersByTime(PLATE_LOOK_POLL_MS * 5); });
    expect(api.get, '終わったら聞かない').toHaveBeenCalledTimes(1);
    const remount = renderHook(() => usePlateLook(null, 'tab-1'));
    expect(remount.result.current.look?.state, '残すのも終わりの答え').toBe('FULL');
    remount.unmount();
    act(() => result.current.restore());
    expect(result.current.look?.state).toBe('FULL');

    api.start.mockResolvedValue({ ...READING, id: 'b2' });
    api.get.mockReset();
    api.get.mockRejectedValue({ response: { status: 404 } });
    act(() => result.current.start());
    await flush();
    await act(async () => { vi.advanceTimersByTime(PLATE_LOOK_POLL_MS); });
    await flush();
    await act(async () => { vi.advanceTimersByTime(PLATE_LOOK_POLL_MS * 5); });
    expect(api.get, '404 の後は聞かない').toHaveBeenCalledTimes(1);
    expect(result.current.look?.id).toBe('b2');
  });

  it('🔴 タブを次の客に使い直したら（forgetPlateLook）、隠していた前の車の答えは戻らない・読み中なら止める（#1933 A 審 R1）', async () => {
    api.start.mockResolvedValue(FULL);
    const { result } = renderHook(() => usePlateLook(null, 'tab-1'));
    act(() => result.current.start());
    await flush();
    act(() => result.current.hide());
    act(() => forgetPlateLook('tab-1'));
    act(() => result.current.restore());
    expect(result.current.open, '車 B の伝票の上に車 A の小窓を出さない').toBe(false);
    expect(result.current.look).toBeNull();
    const again = renderHook(() => usePlateLook(null, 'tab-1'));
    act(() => again.result.current.restore());
    expect(again.result.current.look, '描き直しても戻らない').toBeNull();

    api.start.mockResolvedValue({ ...READING, id: 'c3' });
    api.stop.mockResolvedValue({ ...READING, id: 'c3' });
    act(() => result.current.start());
    await flush();
    act(() => forgetPlateLook('tab-1'));
    expect(api.stop, '読み中の回は止める').toHaveBeenCalledWith('c3');
    expect(result.current.open).toBe(false);
  });

  it('別のタブを使い直しても、こちらの答えは残る', async () => {
    api.start.mockResolvedValue(FULL);
    const { result } = renderHook(() => usePlateLook(null, 'tab-1'));
    act(() => result.current.start());
    await flush();
    act(() => result.current.hide());
    act(() => forgetPlateLook('tab-2'));
    act(() => result.current.restore());
    expect(result.current.look?.plateNo).toBe('1234');
  });

  it('🔴 最初の返事が来る前に隠して戻っても、小窓を開き直す（Codex #1933）', async () => {
    let answer: (l: typeof FULL) => void = () => {};
    api.start.mockReturnValue(new Promise((res) => { answer = res; }));
    const { result } = renderHook(() => usePlateLook(null, 'tab-1'));
    act(() => result.current.start());
    act(() => result.current.hide());
    act(() => result.current.restore());
    expect(result.current.open, '答えの id がまだ無くても開く').toBe(true);
    await act(async () => { answer(FULL); await Promise.resolve(); });
    expect(result.current.look?.plateNo).toBe('1234');
    expect(result.current.open).toBe(true);
  });

  it('閉じた（✕）後の restore では開かない', async () => {
    api.start.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => usePlateLook(null, 'tab-1'));
    act(() => result.current.start());
    act(() => result.current.hide());
    act(() => result.current.close());
    act(() => result.current.restore());
    expect(result.current.open).toBe(false);
  });
});
