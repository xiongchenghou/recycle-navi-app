// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import SlipViewPrefsMenu from './SlipViewPrefsMenu';
import { useOrderLayoutStore } from '../stores/useOrderLayoutStore';
import { useEntrySkinStore } from '../stores/useEntrySkinStore';
import { ENTRY_SKINS } from '../utils/entrySkin';

// ☰「見た目」（開単頁左側の皮肤・人ごと・大王 2026-11-19 問答卡）
const setWidth = (w: number) => { Object.defineProperty(window, 'innerWidth', { configurable: true, value: w }); };

beforeEach(() => {
  localStorage.clear();
  useEntrySkinStore.setState({ skin: 'classic', operatorId: null });
});
afterEach(() => { cleanup(); setWidth(1024); });

describe('☰ の見た目', () => {
  it('5 つが並び、既定は「元のまま」が押された状態。押したものだけが押された状態になる', () => {
    setWidth(2400);
    useOrderLayoutStore.setState({ layout: 'rail' });
    render(<SlipViewPrefsMenu />);
    const row = screen.getByTestId('slip-skin-row');
    expect(row.querySelectorAll('button').length).toBe(ENTRY_SKINS.length);
    expect(screen.getByTestId('slip-skin-classic').getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByTestId('slip-skin-v6'));
    expect(useEntrySkinStore.getState().skin).toBe('v6');
    const pressed = ENTRY_SKINS.filter(s => screen.getByTestId(`slip-skin-${s}`).getAttribute('aria-pressed') === 'true');
    expect(pressed).toEqual(['v6']);
  });

  it('元の配置でも・幅が狭くても押せる（色と線だけなので配置を問わない）', () => {
    for (const [w, layout] of [[2400, 'classic'], [1280, 'rail'], [1280, 'classic']] as const) {
      setWidth(w);
      useOrderLayoutStore.setState({ layout });
      render(<SlipViewPrefsMenu />);
      const v9 = screen.getByTestId('slip-skin-v9') as HTMLButtonElement;
      expect(v9.disabled).toBe(false);
      fireEvent.click(v9);
      expect(useEntrySkinStore.getState().skin).toBe('v9');
      useEntrySkinStore.setState({ skin: 'classic' });
      cleanup();
    }
  });
});
