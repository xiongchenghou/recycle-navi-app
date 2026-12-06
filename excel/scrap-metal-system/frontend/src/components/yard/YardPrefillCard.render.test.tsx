// @vitest-environment jsdom
//
// 車号の欄の下に浮く来車の札（裁定 256〔仮番〕・D 稿 ②）。
// - 浮き層（body へ fixed）で、欄の親には何も足さない（裁定 111）
// - 位置は欄の真下 4px・右へはみ出すなら窓の内側へ寄せる・欄が見えない間は隠す
// - 釦を押しても車号の欄から焦点を奪わない（Enter で入れられるまま）
// - 客の名前は書かない（ナンバーは身分ではない）
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef, type RefObject } from 'react';
import type { YardArrival } from '../../api/yardArrivals';

vi.mock('../../api/yardArrivals', () => ({
  yardArrivalApi: { plateImage: vi.fn(() => Promise.reject(new Error('none'))) },
}));

import YardPrefillCard from './YardPrefillCard';
import { useLayoutStore } from '../../stores/useLayoutStore';

const car: YardArrival = {
  id: 7, plateNo: '1234', region: '湘南', classNo: '330', kana: 'す', full: true, seenAt: '2026-11-10T10:05:00',
};

let rect = { left: 100, top: 50, bottom: 80, width: 120, height: 30 };

function Host({ arrival = car, onAdopt = () => {}, onSkip = () => {}, hint = null as Parameters<typeof YardPrefillCard>[0]['hint'] }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div data-testid="host">
      <input data-testid="plate" ref={ref} />
      <YardPrefillCard anchorRef={ref as RefObject<HTMLElement | null>} arrival={arrival} hint={hint} onAdopt={onAdopt} onSkip={onSkip} />
    </div>
  );
}

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  rect = { left: 100, top: 50, bottom: 80, width: 120, height: 30 };
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({
    ...rect, right: rect.left + rect.width, x: rect.left, y: rect.top, toJSON: () => ({}),
  }) as DOMRect);
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const card = () => screen.getByTestId('yard-prefill-card');

describe('YardPrefillCard', () => {
  it('body 直下の fixed の浮き層で、欄の親には何も足さない', () => {
    render(<Host />);
    expect(card().parentElement).toBe(document.body);
    expect(card().style.position).toBe('fixed');
    expect(screen.getByTestId('host').children).toHaveLength(1);
  });

  it('欄の真下 4px・左は欄の左に揃える', () => {
    render(<Host />);
    expect(card().style.left).toBe('100px');
    expect(card().style.top).toBe('84px');
    expect(card().style.visibility).toBe('visible');
  });

  it('右へはみ出すなら窓の内側（右端 8px）へ寄せ、左へは 8px より出さない', () => {
    rect = { ...rect, left: 1100 };
    render(<Host />);
    expect(card().style.left).toBe(`${1280 - 320 - 8}px`);
    cleanup();
    rect = { ...rect, left: -50 };
    render(<Host />);
    expect(card().style.left).toBe('8px');
  });

  it('欄の大きさが 0（隠れているタブ）なら札も見せない', () => {
    rect = { left: 0, top: 0, bottom: 0, width: 0, height: 0 };
    render(<Host />);
    expect(card().style.visibility).toBe('hidden');
  });

  it('入れる／✕ を押しても車号の欄の焦点を奪わない（mousedown を止める）', () => {
    const onAdopt = vi.fn();
    const onSkip = vi.fn();
    render(<Host onAdopt={onAdopt} onSkip={onSkip} />);
    const input = screen.getByTestId('plate');
    input.focus();
    for (const id of ['yard-prefill-adopt', 'yard-prefill-skip']) {
      const ok = fireEvent.mouseDown(screen.getByTestId(id));
      expect(ok).toBe(false); // preventDefault された
    }
    expect(document.activeElement).toBe(input);
    fireEvent.click(screen.getByTestId('yard-prefill-adopt'));
    fireEvent.click(screen.getByTestId('yard-prefill-skip'));
    expect(onAdopt).toHaveBeenCalledTimes(1);
    expect(onSkip).toHaveBeenCalledTimes(1);
  });

  it('読みと時刻と案内だけ。4 桁だけの読みは案内が変わる', () => {
    render(<Host hint={{ key: 'serialOnly' }} arrival={{ ...car, region: '', classNo: '', kana: '', full: false }} />);
    expect(screen.getByTestId('yard-prefill-reading').textContent).toContain('1234');
    expect(screen.getByTestId('yard-prefill-hint').textContent).not.toBe('');
    const serialOnly = screen.getByTestId('yard-prefill-hint').textContent;
    cleanup();
    render(<Host hint={{ key: 'enter' }} />);
    expect(screen.getByTestId('yard-prefill-hint').textContent).not.toBe(serialOnly);
  });
});
