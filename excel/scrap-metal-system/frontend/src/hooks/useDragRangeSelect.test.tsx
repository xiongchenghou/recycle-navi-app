// @vitest-environment jsdom
import { useRef } from 'react';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { useDragRangeSelect } from './useDragRangeSelect';

// 開単頁（useSlipCellSelection）と取引履歴（useHistoryCellSelection）が共用する拖しの状態機械。
// jsdom には座標が無いので cellAtPoint を「x<15 は A・それ以外は B」の 1 行の表として渡す。

type Pair = (a: string, b: string) => void;
type Calls = { start: Mock<Pair>; end: Mock<Pair>; cancel: Mock<() => void> };

function Grid({ calls }: { calls: Calls }) {
  const ref = useRef<HTMLTableSectionElement | null>(null);
  useDragRangeSelect<string>({
    enabled: true,
    containerRef: ref,
    cellOf: (t) => (t instanceof HTMLElement ? t.closest('td')?.dataset.c ?? null : null),
    cellAtPoint: (x) => (x < 15 ? 'a' : 'b'),
    same: (a, b) => a === b,
    onStart: calls.start,
    onMove: () => {},
    onEnd: calls.end,
    onCancel: calls.cancel,
  });
  return (
    <table><tbody ref={ref}><tr><td data-c="a">A</td><td data-c="b">B</td></tr></tbody></table>
  );
}

const setup = () => {
  const calls: Calls = { start: vi.fn<Pair>(), end: vi.fn<Pair>(), cancel: vi.fn<() => void>() };
  const r = render(<Grid calls={calls} />);
  return { calls, a: r.getByText('A') };
};

/** A で押して B へ出る（矩形に入る） */
async function enterRange(a: HTMLElement) {
  fireEvent.pointerDown(a, { button: 0, pointerId: 1, pointerType: 'mouse', clientX: 5, clientY: 0 });
  fireEvent.pointerMove(window, { pointerId: 1, clientX: 30, clientY: 0 });
  await new Promise(r => setTimeout(r, 80));
}

afterEach(cleanup);

describe('useDragRangeSelect — 矩形の途中で止まったら必ず onCancel', () => {
  it('🔴 ウィンドウの焦点が外れた（別の窓へ切り替えた）→ onCancel（呼び出し側の「拖している」印を戻させる）', async () => {
    const { calls, a } = setup();
    await enterRange(a);
    expect(calls.start).toHaveBeenCalledTimes(1);
    fireEvent.blur(window);
    expect(calls.cancel).toHaveBeenCalledTimes(1);
    // 止まった後に離しても「選び終えた」にはしない
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(calls.end).not.toHaveBeenCalled();
  });
  it('🔴 pointercancel（ブラウザが押下を取り上げた）→ onCancel', async () => {
    const { calls, a } = setup();
    await enterRange(a);
    fireEvent.pointerCancel(window, { pointerId: 1 });
    expect(calls.cancel).toHaveBeenCalledTimes(1);
    expect(calls.end).not.toHaveBeenCalled();
  });
  it('Esc → onCancel（従来どおり）', async () => {
    const { calls, a } = setup();
    await enterRange(a);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(calls.cancel).toHaveBeenCalledTimes(1);
  });
  it('まだ矩形に入っていない（押しただけ）なら焦点外れでも onCancel を呼ばない（点一下の選択を消さない）', () => {
    const { calls, a } = setup();
    fireEvent.pointerDown(a, { button: 0, pointerId: 1, pointerType: 'mouse', clientX: 5, clientY: 0 });
    fireEvent.blur(window);
    fireEvent.pointerCancel(window, { pointerId: 1 });
    expect(calls.start).not.toHaveBeenCalled();
    expect(calls.cancel).not.toHaveBeenCalled();
  });
  it('普通に離した → onEnd だけ（onCancel は呼ばない）', async () => {
    const { calls, a } = setup();
    await enterRange(a);
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(calls.end).toHaveBeenCalledWith('a', 'b');
    expect(calls.cancel).not.toHaveBeenCalled();
  });
});

describe('useDragRangeSelect — アンマウント後に遅れて動く定時器を残さない', () => {
  it('🔴 離した直後（60ms 以内）に外れても、click を吞む口の後始末はその場で済み、後から window を触らない（CI「window is not defined」#1941）', async () => {
    const calls: Calls = { start: vi.fn<Pair>(), end: vi.fn<Pair>(), cancel: vi.fn<() => void>() };
    const r = render(<Grid calls={calls} />);
    await enterRange(r.getByText('A'));
    fireEvent.pointerUp(window, { pointerId: 1 });
    const removeSpy = vi.spyOn(window, 'removeEventListener');
    r.unmount();
    const atUnmount = removeSpy.mock.calls.filter(([type]) => type === 'click').length;
    await new Promise(res => setTimeout(res, 100));
    // 外れた後に click の後始末が走る＝テスト環境を壊した後に window を触る（CI で Uncaught ReferenceError）
    expect(removeSpy.mock.calls.filter(([type]) => type === 'click').length).toBe(atUnmount);
    removeSpy.mockRestore();
  });
});
