// @vitest-environment jsdom
import { useRef, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CounterNextActionScope } from './CounterNextAction';
import { FacePrimary } from './CounterFaces';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { BLOCKED_PRESS_DARK_MS, BLOCKED_REASON_FLASH_MS } from '../../hooks/useBlockedPressFlash';
import cueCss from '../../styles/counter-next-action.css?raw';

/** 3-13（iPad 流程改版草稿 52HLVbtLd7ojozowwZKt12）: 灰の釦を押したら 120ms 深く・理由の行を 1 秒濃く。色だけ */
function Scope({ children }: { children: ReactNode }) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  return <CounterNextActionScope rootRef={rootRef} blocked={false} scopeKey="synthetic:PROFILE">
    <div ref={rootRef}>{children}</div>
  </CounterNextActionScope>;
}
const reason = { key: 'counterTablet.required' as const, tone: 'fix' as const };
const btn = () => screen.getByTestId('counter-profile-ok');
const cue = () => btn().closest('[data-next-action]') as HTMLElement;

beforeEach(() => { vi.useFakeTimers(); useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('灰の主釦を押したとき', () => {
  it('🔴 釦は 120ms だけ深く・理由の行は 1 秒濃い', () => {
    render(<Scope><FacePrimary testId="counter-profile-ok" disabled reason={reason} onClick={vi.fn()}>合成</FacePrimary></Scope>);
    expect(cue().getAttribute('data-cue-reason')).toBe('fix');
    expect(btn().className).toContain('disabled:bg-neutral-200');
    expect(cue().getAttribute('data-cue-flash')).toBeNull();
    fireEvent.pointerDown(btn());
    expect(btn().getAttribute('data-blocked-press')).toBe('on');
    expect(btn().className).toContain('disabled:bg-neutral-300');
    expect(btn().className).not.toContain('disabled:bg-neutral-200');
    expect(cue().getAttribute('data-cue-flash')).toBe('on');
    act(() => { vi.advanceTimersByTime(BLOCKED_PRESS_DARK_MS); });
    expect(btn().getAttribute('data-blocked-press')).toBeNull();
    expect(btn().className).toContain('disabled:bg-neutral-200');
    expect(cue().getAttribute('data-cue-flash')).toBe('on');
    act(() => { vi.advanceTimersByTime(BLOCKED_REASON_FLASH_MS - BLOCKED_PRESS_DARK_MS); });
    expect(cue().getAttribute('data-cue-flash')).toBeNull();
  });

  it('押せる釦・他の場所を押しても何も変えない', () => {
    const view = render(<Scope><FacePrimary testId="counter-profile-ok" disabled reason={reason} onClick={vi.fn()}>合成</FacePrimary><p data-testid="elsewhere">x</p></Scope>);
    fireEvent.pointerDown(screen.getByTestId('elsewhere'));
    expect(btn().getAttribute('data-blocked-press')).toBeNull();
    view.rerender(<Scope><FacePrimary testId="counter-profile-ok" onClick={vi.fn()}>合成</FacePrimary></Scope>);
    fireEvent.pointerDown(btn());
    expect(btn().getAttribute('data-blocked-press')).toBeNull();
  });

  it('濃くする規則は色だけ（大きさ・位置を持たない・裁定 111）', () => {
    const rules = [...cueCss.matchAll(/\[data-cue-flash="on"\][^{]*\{([^}]*)\}/g)].map(m => m[1].trim());
    expect(rules).toHaveLength(3);
    for (const body of rules) expect(body).toMatch(/^color: #[0-9a-f]{6};$/);
  });
});
