// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import LoadGate from './LoadGate';
import LoadCheckFailed from './LoadCheckFailed';

afterEach(() => { cleanup(); vi.useRealTimers(); });

const sk = <div data-testid="sk">骨架</div>;

describe('LoadGate: 首屏の要求が全部返るまで骨架、揃ったら一度で画く（最高指示 111 ④）', () => {
  it('settled が偽の間は骨架だけ、真になったら中身だけ', () => {
    const { queryByTestId, getByText, rerender } = render(<LoadGate settled={false} skeleton={sk}><p>中身</p></LoadGate>);
    expect(queryByTestId('sk')).not.toBeNull();
    expect(() => getByText('中身')).toThrow();
    rerender(<LoadGate settled skeleton={sk}><p>中身</p></LoadGate>);
    expect(queryByTestId('sk')).toBeNull();
    getByText('中身');
  });

  it('一度画いたら、後の再読込（settled が偽へ戻る）で骨架へ戻さない', () => {
    const { queryByTestId, rerender } = render(<LoadGate settled skeleton={sk}><p>中身</p></LoadGate>);
    rerender(<LoadGate settled={false} skeleton={sk}><p>中身</p></LoadGate>);
    expect(queryByTestId('sk')).toBeNull();
  });

  it('resetKey が変わったら骨架からやり直す', () => {
    const { queryByTestId, rerender } = render(<LoadGate settled resetKey={1} skeleton={sk}><p>中身</p></LoadGate>);
    rerender(<LoadGate settled={false} resetKey={2} skeleton={sk}><p>中身</p></LoadGate>);
    expect(queryByTestId('sk')).not.toBeNull();
    rerender(<LoadGate settled resetKey={2} skeleton={sk}><p>中身</p></LoadGate>);
    expect(queryByTestId('sk')).toBeNull();
  });

  it('resetKey が換わった描画で、旧い中身を 1 フレームも画かない（A 査読 #1058）', () => {
    let renders = 0;
    const Child = () => { renders += 1; return <p>中身</p>; };
    const { queryByTestId, rerender } = render(<LoadGate settled resetKey={1} skeleton={sk}><Child /></LoadGate>);
    expect(renders).toBe(1);
    rerender(<LoadGate settled={false} resetKey={2} skeleton={sk}><Child /></LoadGate>);
    expect(renders).toBe(1);
    expect(queryByTestId('sk')).not.toBeNull();
  });

  it('2 秒を超えたら骨架に重ねて「読み込み中…」（absolute なので形は変わらない）', () => {
    vi.useFakeTimers();
    const { container } = render(<LoadGate settled={false} skeleton={sk}><p>中身</p></LoadGate>);
    expect(container.querySelector('[data-load-gate-slow]')).toBeNull();
    act(() => { vi.advanceTimersByTime(2001); });
    const slow = container.querySelector('[data-load-gate-slow]') as HTMLElement;
    expect(slow.className.split(/\s+/)).toContain('absolute');
  });
});

describe('LoadCheckFailed: 警告の場所に失敗と再確認の出口', () => {
  it('再確認を押すと onRetry', () => {
    const onRetry = vi.fn();
    const { getByRole } = render(<LoadCheckFailed onRetry={onRetry} />);
    fireEvent.click(getByRole('button'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
