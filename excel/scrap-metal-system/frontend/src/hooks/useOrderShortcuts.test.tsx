// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';

const prefs = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock('../api/uiPrefs', () => ({ uiPrefsApi: prefs }));
import { useOrderShortcuts } from './useOrderShortcuts';
import { useOrderShortcutStore } from '../stores/useOrderShortcutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { DEFAULT_SHORTCUTS } from '../utils/orderShortcuts';
import { useScaleStore } from './useScaleLive';
import type { ScaleBoth, ScaleOne } from '../api/scale';

const handlers = { cashRefill: vi.fn(), allOrders: vi.fn(), drafts: vi.fn(), scaleGross: vi.fn(), scaleTare: vi.fn(), scaleSmall: vi.fn() };
function Probe() { useOrderShortcuts(handlers); return null; }

beforeEach(() => {
  Object.values(handlers).forEach((h) => h.mockReset());
  prefs.get.mockReset(); prefs.put.mockReset();
  useAuthStore.setState({ operatorId: null });
  useOrderShortcutStore.setState({ bindings: { ...DEFAULT_SHORTCUTS }, loadedFor: null });
});
afterEach(() => { cleanup(); document.body.innerHTML = ''; });

describe('キーの押し続け（OS のキーリピート）', () => {
  it('🔴 押し続けても 1 回だけ動く。リピートも本人のキーなので後ろの聞き手とブラウザへは渡さない', () => {
    const behind = vi.fn();
    window.addEventListener('keydown', behind);
    try {
      render(<Probe />);
      expect(fireEvent.keyDown(document.body, { key: 'F4', code: 'F4' })).toBe(false);
      for (let i = 0; i < 3; i++) expect(fireEvent.keyDown(document.body, { key: 'F4', code: 'F4', repeat: true })).toBe(false);
      expect(handlers.cashRefill).toHaveBeenCalledTimes(1);
      expect(behind).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', behind);
    }
  });
  it('離してもう一度押せばまた動く', () => {
    render(<Probe />);
    fireEvent.keyDown(document.body, { key: 'F4', code: 'F4' });
    fireEvent.keyUp(document.body, { key: 'F4', code: 'F4' });
    fireEvent.keyDown(document.body, { key: 'F4', code: 'F4' });
    expect(handlers.cashRefill).toHaveBeenCalledTimes(2);
  });
});

describe('大秤の読み取りのキー（裁定 228）', () => {
  const one = (enabled: boolean): ScaleOne => ({ enabled, connected: enabled, value: enabled ? 5620 : null, stable: enabled, seq: enabled ? 7 : null, taken: false, ageMs: 100, step: 10 });
  const both = (enabled: boolean): ScaleBoth => ({ token: 'b:1', small: one(false), truck: one(enabled) });
  afterEach(() => { useScaleStore.getState().set(null); });
  it('🔴 開関 ON: F8 は大秤へ。窓の聞き手（F8 で iPad へ跳ぶ）へ渡さない・入力欄の中からでも', () => {
    useScaleStore.getState().set(both(true));
    const ipadF8 = vi.fn();
    window.addEventListener('keydown', ipadF8);
    try {
      render(<Probe />);
      const input = document.createElement('input');
      document.body.append(input);
      expect(fireEvent.keyDown(input, { key: 'F8', code: 'F8' })).toBe(false);
      expect(handlers.scaleGross).toHaveBeenCalledTimes(1);
      expect(ipadF8).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', ipadF8);
    }
  });
  it('通信が切れても（both=null）開関 ON だった間は F8 を iPad へ渡さない', () => {
    useScaleStore.getState().set(both(true));
    const ipadF8 = vi.fn();
    window.addEventListener('keydown', ipadF8);
    try {
      render(<Probe />);
      act(() => useScaleStore.getState().set(null));
      expect(fireEvent.keyDown(document.body, { key: 'F8', code: 'F8' })).toBe(false);
      expect(ipadF8).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', ipadF8);
    }
  });
  it('🔴 開関 ON: F9 は皮重へ。小秤の F9 へ渡さない', () => {
    useScaleStore.getState().set(both(true));
    render(<Probe />);
    const input = document.createElement('input');
    document.body.append(input);
    const cellF9 = vi.fn();
    input.addEventListener('keydown', cellF9);
    expect(fireEvent.keyDown(input, { key: 'F9', code: 'F9' })).toBe(false);
    expect(handlers.scaleTare).toHaveBeenCalledTimes(1);
    expect(cellF9).not.toHaveBeenCalled();
  });
  it('🔴 開関 OFF: F9 も奪わない（小秤のまま）', () => {
    useScaleStore.getState().set(both(false));
    render(<Probe />);
    expect(fireEvent.keyDown(document.body, { key: 'F9', code: 'F9' })).toBe(true);
    expect(handlers.scaleTare).not.toHaveBeenCalled();
  });
  it('小秤の録ったキーは小秤 ON の間だけ', () => {
    useOrderShortcutStore.setState({ bindings: { ...DEFAULT_SHORTCUTS, scaleSmall: 'F6' } });
    useScaleStore.getState().set(both(false));
    render(<Probe />);
    expect(fireEvent.keyDown(document.body, { key: 'F6', code: 'F6' })).toBe(true);
    act(() => useScaleStore.getState().set({ token: 'b:2', small: one(true), truck: one(false) }));
    expect(fireEvent.keyDown(document.body, { key: 'F6', code: 'F6' })).toBe(false);
    expect(handlers.scaleSmall).toHaveBeenCalledTimes(1);
  });
  it('🔴 頁を離れると表示用の gate も落ちる（他の頁の F8 の字を消さない）', () => {
    useScaleStore.getState().set(both(true));
    const { unmount } = render(<Probe />);
    expect(useOrderShortcutStore.getState().gate).toMatchObject({ pageMounted: true, truckOn: true });
    unmount();
    expect(useOrderShortcutStore.getState().gate.pageMounted).toBe(false);
  });
  it('🔴 開関 OFF: F8 を奪わない（iPad へ跳ぶ今までの F8 のまま）', () => {
    useScaleStore.getState().set(both(false));
    const ipadF8 = vi.fn();
    window.addEventListener('keydown', ipadF8);
    try {
      render(<Probe />);
      expect(fireEvent.keyDown(document.body, { key: 'F8', code: 'F8' })).toBe(true);
      expect(handlers.scaleGross).not.toHaveBeenCalled();
      expect(ipadF8).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('keydown', ipadF8);
    }
  });
});

describe('useOrderShortcuts（窓の捕獲段で一番先・大王「有最高执行权」）', () => {
  it('本人のキーは後ろの固定キー（document の聞き手）より先に取り、既定動作も止める', () => {
    useOrderShortcutStore.setState({ bindings: { ...DEFAULT_SHORTCUTS, scaleGross: null, drafts: 'F8' } });
    const pageF8 = vi.fn();
    document.addEventListener('keydown', pageF8);
    try {
      render(<Probe />);
      const notCancelled = fireEvent.keyDown(document.body, { key: 'F8', code: 'F8' });
      expect(handlers.drafts).toHaveBeenCalledTimes(1);
      expect(pageF8).not.toHaveBeenCalled();
      expect(notCancelled).toBe(false);
      // 本人のキーでないものは素通し
      fireEvent.keyDown(document.body, { key: 'F2', code: 'F2' });
      expect(pageF8).toHaveBeenCalledTimes(1);
    } finally {
      document.removeEventListener('keydown', pageF8);
    }
  });

  it('既定の F4 と Ctrl+Shift+O が効く（入力欄の中からでも）', () => {
    render(<Probe />);
    const input = document.createElement('input');
    document.body.append(input);
    fireEvent.keyDown(input, { key: 'F4', code: 'F4' });
    fireEvent.keyDown(input, { key: 'O', code: 'KeyO', ctrlKey: true, shiftKey: true });
    expect(handlers.cashRefill).toHaveBeenCalledTimes(1);
    expect(handlers.allOrders).toHaveBeenCalledTimes(1);
  });

  it('日本語の変換中・弹窗（aria-modal）の間・下拉の上の F4 では取らない', () => {
    render(<Probe />);
    const select = document.createElement('select');
    select.innerHTML = '<option>a</option>';
    document.body.append(select);
    expect(fireEvent.keyDown(select, { key: 'F4', code: 'F4' })).toBe(true);   // Windows の下拉展開を残す
    fireEvent.keyDown(document.body, { key: 'F4', code: 'F4', isComposing: true });
    fireEvent.keyDown(document.body, { key: 'F4', code: 'F4', keyCode: 229 });
    const modal = document.createElement('div');
    modal.setAttribute('aria-modal', 'true');
    document.body.append(modal);
    fireEvent.keyDown(document.body, { key: 'F4', code: 'F4' });
    expect(handlers.cashRefill).not.toHaveBeenCalled();
    modal.remove();
    fireEvent.keyDown(document.body, { key: 'F4', code: 'F4' });
    expect(handlers.cashRefill).toHaveBeenCalledTimes(1);
  });

  it('外したキーはもう取らない（F4 を外せば本頁の他の処理へ渡る）', () => {
    useOrderShortcutStore.setState({ bindings: { ...DEFAULT_SHORTCUTS, cashRefill: null } });
    render(<Probe />);
    expect(fireEvent.keyDown(document.body, { key: 'F4', code: 'F4' })).toBe(true);
    expect(handlers.cashRefill).not.toHaveBeenCalled();
  });

  it('ログイン中の本人の設定を読む。読めなければ既定で動く（営業を止めない）', async () => {
    prefs.get.mockResolvedValueOnce({ version: 1, bindings: { drafts: 'Alt+D' } });
    useAuthStore.setState({ operatorId: 7 });
    render(<Probe />);
    await vi.waitFor(() => expect(useOrderShortcutStore.getState().bindings.drafts).toBe('Alt+D'));
    expect(prefs.get).toHaveBeenCalledWith('orderPage.shortcuts');
    expect(useOrderShortcutStore.getState().bindings.cashRefill).toBeNull();

    cleanup();
    prefs.get.mockRejectedValueOnce(new Error('offline'));
    useAuthStore.setState({ operatorId: 8 });
    render(<Probe />);
    await vi.waitFor(() => expect(prefs.get).toHaveBeenCalledTimes(2));
    expect(useOrderShortcutStore.getState().bindings).toEqual(DEFAULT_SHORTCUTS);
  });
});
