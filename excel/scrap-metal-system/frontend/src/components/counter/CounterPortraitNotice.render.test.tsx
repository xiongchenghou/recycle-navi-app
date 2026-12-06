// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import CounterPortraitNotice, { isCounterPortrait } from './CounterPortraitNotice';

/*
 * 🔴 裁定 71-18: 受付 iPad は横置きだけ。縦にされたら全画面で「画面を横にしてください」を三語同時に出す。
 * 浮き層（fixed）で重ねるだけ —— 下の頁の物は 1px も動かさない（裁定 111）。
 */
function setViewport(width: number, height: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
  act(() => { window.dispatchEvent(new Event('resize')); });
}

afterEach(() => { cleanup(); setViewport(1024, 768); });

describe('isCounterPortrait', () => {
  it('高さが幅より大きいときだけ縦（正方形・横・キーボードで低くなった横は縦ではない）', () => {
    expect(isCounterPortrait(820, 1180)).toBe(true);
    expect(isCounterPortrait(1180, 820)).toBe(false);
    expect(isCounterPortrait(1180, 400)).toBe(false);
    expect(isCounterPortrait(800, 800)).toBe(false);
    expect(isCounterPortrait(0, 0)).toBe(false);
  });
});

describe('CounterPortraitNotice', () => {
  it('🔴 横なら何も出さない', () => {
    setViewport(1180, 820);
    render(<CounterPortraitNotice />);
    expect(screen.queryByTestId('counter-portrait-notice')).toBeNull();
  });

  it('🔴 縦にされたら全画面の浮き層で三語同時に出し、横へ戻せば消える', () => {
    setViewport(1180, 820);
    render(<CounterPortraitNotice />);
    setViewport(820, 1180);
    const el = screen.getByTestId('counter-portrait-notice');
    expect(el.className).toMatch(/\bfixed\b/);
    expect(el.className).toMatch(/\binset-0\b/);
    expect(el.textContent).toContain('画面を横にしてください');
    expect(el.textContent).toContain('Please turn the screen sideways');
    expect(el.textContent).toContain('请把屏幕横过来');
    setViewport(1180, 820);
    expect(screen.queryByTestId('counter-portrait-notice')).toBeNull();
  });

  it('🔴 受付頁は版面の外（shell の兄弟）に載せる —— 版面の流れに入らない', () => {
    const src = readFileSync(resolve(__dirname, '../../pages/CounterTabletPage.tsx'), 'utf8');
    expect(src).toMatch(/<CounterPortraitNotice \/>\s*<\/I18nContext\.Provider>/);
  });

  it('🔴 受付頁は前回ご来店を一切扱わない（裁定 71-8・客には見せない）', () => {
    const src = readFileSync(resolve(__dirname, '../../pages/CounterTabletPage.tsx'), 'utf8');
    expect(src).not.toMatch(/lastVisit|counter-last-visit|counter\.identity\.lastVisit/);
  });
});
