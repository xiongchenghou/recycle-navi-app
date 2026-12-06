// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import SlipViewPrefsMenu from './SlipViewPrefsMenu';
import tabBarSrc from './TabBar.tsx?raw';
import { useOrderLayoutStore } from '../stores/useOrderLayoutStore';
import { useScaleMeterColorStore } from '../stores/useScaleMeterColorStore';
import { useOrderShortcutStore } from '../stores/useOrderShortcutStore';
import { ORDER_SHORTCUT_EVENT, SHORTCUT_ACTIONS } from '../utils/orderShortcuts';
import { SCALE_METER_COLOR_KEY, SCALE_METER_COLORS, SCALE_METER_DARK_COLORS, SCALE_METER_LIGHT_COLORS, SCALE_METER_PICK_PRESETS } from '../utils/scaleMeterColor';

// ☰「大秤の色」（端末ごと・大王 11-19「每台电脑记住」→ 11-22 D 草稿 v4「明るい 3＋深い 6＋自選」）
const setWidth = (w: number) => { Object.defineProperty(window, 'innerWidth', { configurable: true, value: w }); };
const railMenu = () => {
  setWidth(2400);
  useOrderLayoutStore.setState({ layout: 'rail' });
  render(<SlipViewPrefsMenu />);
};

beforeEach(() => {
  localStorage.clear();
  useScaleMeterColorStore.setState({ color: 'white', customHex: null });
});
afterEach(() => { cleanup(); setWidth(1024); });

describe('☰ の大秤の色', () => {
  it('明るい 3 色・深い 6 色の 2 組と「自選」が並び、押した色がこのパソコンに残る（既定は白が押された状態）', () => {
    railMenu();
    const row = screen.getByTestId('slip-meter-color-row');
    expect(row.hasAttribute('data-inactive')).toBe(false);
    const light = screen.getByTestId('slip-meter-color-group-light');
    const dark = screen.getByTestId('slip-meter-color-group-dark');
    SCALE_METER_LIGHT_COLORS.forEach(c => expect(light.contains(screen.getByTestId(`slip-meter-color-${c}`))).toBe(true));
    SCALE_METER_DARK_COLORS.forEach(c => expect(dark.contains(screen.getByTestId(`slip-meter-color-${c}`))).toBe(true));
    expect(SCALE_METER_COLORS).toHaveLength(9);
    expect(screen.getByTestId('slip-meter-color-custom')).toBeTruthy();
    expect(screen.getByTestId('slip-meter-color-white').getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByTestId('slip-meter-color-green'));
    expect(useScaleMeterColorStore.getState().color).toBe('green');
    expect(localStorage.getItem(SCALE_METER_COLOR_KEY)).toBe('green');
    expect(screen.getByTestId('slip-meter-color-green').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('slip-meter-color-white').getAttribute('aria-pressed')).toBe('false');
  });

  it('元の配置では行は残したまま押せない（自選も・メーターが無い・行を消して下を動かさない＝111）', () => {
    setWidth(2400);
    useOrderLayoutStore.setState({ layout: 'classic' });
    render(<SlipViewPrefsMenu />);
    const row = screen.getByTestId('slip-meter-color-row');
    expect(row.hasAttribute('data-inactive')).toBe(true);
    const green = screen.getByTestId('slip-meter-color-green') as HTMLButtonElement;
    expect(green.disabled).toBe(true);
    expect((screen.getByTestId('slip-meter-color-custom') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(green);
    fireEvent.click(screen.getByTestId('slip-meter-color-custom'));
    expect(useScaleMeterColorStore.getState().color).toBe('white');
    expect(localStorage.getItem(SCALE_METER_COLOR_KEY)).toBeNull();
    expect(screen.queryByTestId('scale-meter-color-picker')).toBeNull();
  });

  it('新しい配置を選んでいても幅が足りず元の配置で描いているときも押せない', () => {
    setWidth(1280);
    useOrderLayoutStore.setState({ layout: 'rail' });
    render(<SlipViewPrefsMenu />);
    expect((screen.getByTestId('slip-meter-color-green') as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('☰ の大秤の色: 自選（どんな色でも・大王 11-22「换任意一种颜色」）', () => {
  it('「やめる」で閉じると何も変わらない', () => {
    railMenu();
    fireEvent.click(screen.getByTestId('slip-meter-color-custom'));
    expect(screen.getByTestId('scale-meter-color-picker')).toBeTruthy();
    fireEvent.click(screen.getByTestId('scale-meter-pick-cancel'));
    expect(screen.queryByTestId('scale-meter-color-picker')).toBeNull();
    expect(useScaleMeterColorStore.getState().color).toBe('white');
    expect(localStorage.getItem(SCALE_METER_COLOR_KEY)).toBeNull();
  });

  it('よく使う色を押して「この色にする」で custom:#… が残り、自選が押された状態になる', () => {
    railMenu();
    fireEvent.click(screen.getByTestId('slip-meter-color-custom'));
    const pick = SCALE_METER_PICK_PRESETS[4];
    fireEvent.click(screen.getByTestId(`scale-meter-pick-${pick.slice(1)}`));
    expect(screen.getByTestId('scale-meter-pick-hex').textContent).toBe(pick.toUpperCase());
    // 選んだだけでは憶えない
    expect(useScaleMeterColorStore.getState().color).toBe('white');
    fireEvent.click(screen.getByTestId('scale-meter-pick-use'));
    expect(screen.queryByTestId('scale-meter-color-picker')).toBeNull();
    expect(useScaleMeterColorStore.getState().color).toBe(`custom:${pick}`);
    expect(useScaleMeterColorStore.getState().customHex).toBe(pick);
    expect(localStorage.getItem(SCALE_METER_COLOR_KEY)).toBe(`custom:${pick}`);
    expect(screen.getByTestId('slip-meter-color-custom').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('slip-meter-color-white').getAttribute('aria-pressed')).toBe('false');
  });

  it('色あい・明るさは鍵盤の ←/→ でも動き、その色で保存できる', () => {
    railMenu();
    fireEvent.click(screen.getByTestId('slip-meter-color-custom'));
    const hue = screen.getByTestId('scale-meter-pick-hue');
    const before = screen.getByTestId('scale-meter-pick-hex').textContent;
    const h0 = Number(hue.getAttribute('aria-valuenow'));
    fireEvent.keyDown(hue, { key: 'ArrowRight' });
    fireEvent.keyDown(hue, { key: 'ArrowRight' });
    expect(Number(hue.getAttribute('aria-valuenow'))).toBe(h0 + 10);
    const light = screen.getByTestId('scale-meter-pick-lightness');
    const l0 = Number(light.getAttribute('aria-valuenow'));
    fireEvent.keyDown(light, { key: 'ArrowLeft' });
    expect(Number(light.getAttribute('aria-valuenow'))).toBe(l0 - 2);
    const after = screen.getByTestId('scale-meter-pick-hex').textContent!;
    expect(after).not.toBe(before);
    fireEvent.click(screen.getByTestId('scale-meter-pick-use'));
    expect(useScaleMeterColorStore.getState().color).toBe(`custom:${after.toLowerCase()}`);
  });

  it('前に選んだ自選色から開き、見本の計器 2 枚が出る', () => {
    useScaleMeterColorStore.setState({ color: 'navy', customHex: '#2e2540' });
    railMenu();
    fireEvent.click(screen.getByTestId('slip-meter-color-custom'));
    expect(screen.getByTestId('scale-meter-pick-hex').textContent).toBe('#2E2540');
    expect(screen.getByTestId('scale-meter-pick-preview-ready')).toBeTruthy();
    expect(screen.getByTestId('scale-meter-pick-preview-moving')).toBeTruthy();
  });
});

describe('☰ の大秤の色: 自選の快捷键（裁定 234・既定なし）', () => {
  const press = () => act(() => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'scaleMeterPick' })); });

  it('操作の一覧に入っていて、釦の右に本人のキーが出る（既定は空）', () => {
    expect(SHORTCUT_ACTIONS).toContain('scaleMeterPick');
    railMenu();
    const caps = screen.getByTestId('order-shortcut-caps-scaleMeterPick');
    expect(caps.textContent).toBe('');
    expect(caps.previousElementSibling).toBe(screen.getByTestId('slip-meter-color-custom'));
    act(() => { useOrderShortcutStore.setState(s => ({ bindings: { ...s.bindings, scaleMeterPick: 'F7' } })); });
    expect(caps.textContent).toBe('F7');
  });

  it('キーを受けるのは TabBar の useOrderShortcuts（handlers は Partial なので型では捕まらない・ここで配線を固定）', () => {
    expect(tabBarSrc.length).toBeGreaterThan(10_000); // 母数
    expect(tabBarSrc).toMatch(/scaleMeterPick: \(\) => \{ window\.dispatchEvent\(new CustomEvent\(ORDER_SHORTCUT_EVENT, \{ detail: 'scaleMeterPick' \}\)\); \}/);
  });

  it('新しい配置ではキーで色板が開く（☰ を開かなくても）', () => {
    railMenu();
    expect(screen.queryByTestId('scale-meter-color-picker')).toBeNull();
    press();
    expect(screen.getByTestId('scale-meter-color-picker')).toBeTruthy();
  });

  it('元の配置・狭い幅ではキーを押しても開かない（釦と同じ）', () => {
    setWidth(2400);
    useOrderLayoutStore.setState({ layout: 'classic' });
    render(<SlipViewPrefsMenu />);
    press();
    expect(screen.queryByTestId('scale-meter-color-picker')).toBeNull();
    cleanup();
    setWidth(1280);
    useOrderLayoutStore.setState({ layout: 'rail' });
    render(<SlipViewPrefsMenu />);
    press();
    expect(screen.queryByTestId('scale-meter-color-picker')).toBeNull();
  });
});
