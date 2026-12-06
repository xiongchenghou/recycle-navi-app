// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

vi.mock('./CounterFaces', () => ({
  FacePrimary: ({ children, onClick, testId, disabled }: { children: ReactNode; onClick: () => void; testId?: string; disabled?: boolean }) => <button data-testid={testId} disabled={disabled} onClick={onClick}>{children}</button>,
}));
import { CounterSplitDrinkFace, CounterSplitNextFace } from './CounterSplitFaces';

const faceProps = { invite: { title: '招牌', sub: '小字' }, hintKey: 'counterTablet.split.drink.hintNext', primaryKey: 'counterTablet.split.drink.primaryNext', cue: false, onPrimary: () => undefined, onTouch: () => undefined } as const;
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('CounterSplitNextFace', () => {
  it('🔴 入った直後の連打は「はじめる」へ入らない（前の頁の主釦と同じ席）・1 秒後は入る', () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const onStart = vi.fn();
    render(<CounterSplitNextFace ready onStart={onStart} />);
    fireEvent.click(screen.getByTestId('counter-split-start'));
    vi.setSystemTime(1_000_999);
    fireEvent.click(screen.getByTestId('counter-split-start'));
    expect(onStart).not.toHaveBeenCalled();
    vi.setSystemTime(1_001_000);
    fireEvent.click(screen.getByTestId('counter-split-start'));
    expect(onStart).toHaveBeenCalledTimes(1);
  });
});

describe('CounterSplitDrinkFace', () => {
  it('機械の無い頁は招牌の格を出さない・第 1 格が無くても崩れない', () => {
    render(<CounterSplitDrinkFace {...faceProps} machine={null} firstCell={<div data-testid="cell" />} />);
    expect(screen.getByTestId('counter-split-drink').dataset.machine).toBe('false');
    expect(screen.queryByTestId('counter-split-drink-invite')).toBeNull();
    expect(screen.getByTestId('cell')).toBeTruthy();
  });
  it('機械の頁は招牌を出し、5 千未満は第 1 格の段を持たない（招牌が広がる）', () => {
    const { rerender } = render(<CounterSplitDrinkFace {...faceProps} machine={<div />} firstCell={<div data-testid="cell" />} />);
    expect(screen.getByTestId('counter-split-drink-invite').textContent).toContain('招牌');
    expect(screen.getByTestId('counter-split-drink-invite').parentElement?.className).toContain('grid-rows-[176px_1fr_56px]');
    rerender(<CounterSplitDrinkFace {...faceProps} machine={<div />} firstCell={null} />);
    expect(screen.getByTestId('counter-split-drink-invite').parentElement?.className).toContain('grid-rows-[1fr_56px]');
  });
  it('🔴 頁のどこを触っても時計を伸ばす（釦の中でも捕獲で届く）', () => {
    const onTouch = vi.fn(); const onPrimary = vi.fn();
    render(<CounterSplitDrinkFace {...faceProps} machine={null} firstCell={null} onTouch={onTouch} onPrimary={onPrimary} />);
    fireEvent.pointerDown(screen.getByTestId('counter-split-drink-go'));
    expect(onTouch).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('counter-split-drink-go'));
    expect(onPrimary).toHaveBeenCalledTimes(1);
  });
});
