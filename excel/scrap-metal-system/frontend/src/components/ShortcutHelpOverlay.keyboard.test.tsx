// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import ShortcutHelpOverlay from './ShortcutHelpOverlay';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useScaleStore } from '../hooks/useScaleLive';
import type { ScaleOne } from '../api/scale';

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

function renderFromTrigger() {
  const trigger = document.createElement('button');
  trigger.textContent = 'ヘルプを開く位置';
  document.body.appendChild(trigger);
  trigger.focus();
  render(<ShortcutHelpOverlay />);
  fireEvent.keyDown(trigger, { key: '?' });
  return trigger;
}

describe('ShortcutHelpOverlay keyboard ownership', () => {
  it('名前付きダイアログを安全な閉じるボタンで開始し、Tabを内部で循環する', () => {
    renderFromTrigger();

    const dialog = screen.getByRole('dialog', { name: 'キーボードショートカット一覧' });
    const close = screen.getByRole('button', { name: '閉じる' });
    expect(dialog.contains(close)).toBe(true);
    expect(document.activeElement).toBe(close);
    expect(close.className).toContain('max-md:min-h-touch');
    expect(close.className).toContain('max-md:min-w-touch');

    fireEvent.keyDown(close, { key: 'Tab' });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(close);
  });

  it('IMEのEscapeでは閉じず、通常のEscapeで閉じて開始位置へ戻す', () => {
    const trigger = renderFromTrigger();

    fireEvent.keyDown(window, { key: 'Escape', isComposing: true });
    fireEvent.keyDown(window, { key: 'Escape', keyCode: 229 });
    expect(screen.getByRole('dialog')).toBeTruthy();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('背景から閉じても開始位置へ戻す', () => {
    const trigger = renderFromTrigger();
    const backdrop = document.querySelector<HTMLButtonElement>('button[aria-hidden="true"]');
    expect(backdrop).toBeTruthy();

    fireEvent.click(backdrop!);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});

describe('秤の行は開関 ON のときだけ（A 査読 #1076）', () => {
  const one = (enabled: boolean): ScaleOne =>
    ({ enabled, connected: true, value: 1, stable: true, seq: 1, taken: false, ageMs: 1, step: 0.5 });
  afterEach(() => useScaleStore.setState({ both: null }));

  it('両方 OFF なら F9 を並べない（F9 は現金補充などへ素通し）', () => {
    useScaleStore.setState({ both: { token: 't', small: one(false), truck: one(false) } });
    renderFromTrigger();
    const dialog = screen.getByRole('dialog', { name: 'キーボードショートカット一覧' });
    expect(dialog.textContent).not.toContain('F9');
  });

  it('対照：小秤が ON なら F9 を並べる', () => {
    useScaleStore.setState({ both: { token: 't', small: one(true), truck: one(false) } });
    renderFromTrigger();
    const dialog = screen.getByRole('dialog', { name: 'キーボードショートカット一覧' });
    expect(dialog.textContent).toContain('F9');
  });
});
