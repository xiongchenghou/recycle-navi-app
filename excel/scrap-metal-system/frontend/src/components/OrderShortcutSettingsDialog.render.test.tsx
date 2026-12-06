// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const prefs = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock('../api/uiPrefs', () => ({ uiPrefsApi: prefs }));
const toastFn = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn() }));
vi.mock('sonner', () => ({ toast: toastFn }));
import OrderShortcutSettingsDialog from './OrderShortcutSettingsDialog';
import { useOrderShortcutStore } from '../stores/useOrderShortcutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { DEFAULT_SHORTCUTS } from '../utils/orderShortcuts';
import css from '../styles/order-shortcuts.css?raw';

const rec = (id: string) => screen.getByTestId(`order-shortcut-rec-${id}`);
const note = (id: string) => screen.getByTestId(`order-shortcut-note-${id}`);
const flush = async () => { await act(async () => { await Promise.resolve(); }); };

beforeEach(() => {
  prefs.put.mockReset(); prefs.put.mockResolvedValue({ data: {} });
  toastFn.error.mockReset();
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ operatorName: '操作員A' });
  useOrderShortcutStore.setState({ bindings: { ...DEFAULT_SHORTCUTS }, loadedFor: 1 });
});
afterEach(cleanup);

describe('ショートカットの設定窓（D 草稿 RiwJKvWoKf9gwyCVurbp32）', () => {
  it('枠を押すと録る。録れないキーは赤い一行で理由を言い、録り続ける', async () => {
    render(<OrderShortcutSettingsDialog onClose={vi.fn()} />);
    fireEvent.click(rec('drafts'));
    expect(rec('drafts').dataset.tone).toBe('live');
    expect(note('drafts').dataset.kind).toBe('live');
    fireEvent.keyDown(rec('drafts'), { key: 'c', code: 'KeyC', ctrlKey: true });
    expect(note('drafts').dataset.kind).toBe('bad');
    expect(rec('drafts').dataset.tone).toBe('bad');
    fireEvent.keyDown(rec('drafts'), { key: 'n', code: 'KeyN', ctrlKey: true });
    expect(note('drafts').dataset.kind).toBe('bad');
    expect(prefs.put).not.toHaveBeenCalled();
    fireEvent.keyDown(rec('drafts'), { key: 'd', code: 'KeyD', altKey: true });
    await flush();
    expect(useOrderShortcutStore.getState().bindings.drafts).toBe('Alt+D');
    expect(prefs.put).toHaveBeenCalledWith('orderPage.shortcuts', { version: 1, bindings: expect.objectContaining({ drafts: 'Alt+D' }) });
    expect(note('drafts').dataset.kind).toBe('none');
  });

  it('枠を押すと焦点がその枠へ来る（押しても焦点が来ない Safari・脚本の click でもキーが届く・2026-10-26 実測）', () => {
    render(<OrderShortcutSettingsDialog onClose={vi.fn()} />);
    // 開いた時の焦点は最初の行（2026-11-23 から「新しい伝票のタブ」が一番上）
    expect(document.activeElement).toBe(rec('tabNew'));
    fireEvent.click(rec('dailyLedger'));
    expect(document.activeElement).toBe(rec('dailyLedger'));
    expect(rec('dailyLedger').dataset.tone).toBe('live');
  });

  it('本頁の固定キー（F2）は録れて、橙の一行「上書き」＋やめる で戻せる', async () => {
    render(<OrderShortcutSettingsDialog onClose={vi.fn()} />);
    fireEvent.click(rec('inputHistory'));
    fireEvent.keyDown(rec('inputHistory'), { key: 'F2', code: 'F2' });
    await flush();
    expect(useOrderShortcutStore.getState().bindings.inputHistory).toBe('F2');
    expect(note('inputHistory').dataset.kind).toBe('page');
    expect(note('inputHistory').textContent).toContain('F2');
    fireEvent.click(screen.getByRole('button', { name: 'やめる' }));
    await flush();
    expect(useOrderShortcutStore.getState().bindings.inputHistory).toBeNull();
  });

  it('🔴 F8 を他の操作へ録ると大秤の総重量から移ったと言う（裁定 228・黙って奪わない）', async () => {
    render(<OrderShortcutSettingsDialog onClose={vi.fn()} />);
    fireEvent.click(rec('inputHistory'));
    fireEvent.keyDown(rec('inputHistory'), { key: 'F8', code: 'F8' });
    await flush();
    expect(useOrderShortcutStore.getState().bindings.inputHistory).toBe('F8');
    expect(useOrderShortcutStore.getState().bindings.scaleGross).toBeNull();
    expect(note('inputHistory').dataset.kind).toBe('moved');
  });

  it('他の操作のキーを録ると移り、向こうに「移しました」・元に戻すで両方戻る（裁定①）', async () => {
    render(<OrderShortcutSettingsDialog onClose={vi.fn()} />);
    fireEvent.click(rec('drafts'));
    fireEvent.keyDown(rec('drafts'), { key: 'F4', code: 'F4' });
    await flush();
    expect(useOrderShortcutStore.getState().bindings).toMatchObject({ drafts: 'F4', cashRefill: null });
    expect(note('drafts').dataset.kind).toBe('moved');
    expect(note('cashRefill').dataset.kind).toBe('movedOut');
    fireEvent.click(screen.getByRole('button', { name: '元に戻す' }));
    await flush();
    expect(useOrderShortcutStore.getState().bindings).toMatchObject({ drafts: null, cashRefill: 'F4' });
  });

  it('すべて既定に戻すは同じ枠の中で確かめ、はいで既定へ', async () => {
    useOrderShortcutStore.setState({ bindings: { ...DEFAULT_SHORTCUTS, cashRefill: null, drafts: 'Alt+D' } });
    render(<OrderShortcutSettingsDialog onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'すべて既定に戻す' }));
    expect(useOrderShortcutStore.getState().bindings.drafts).toBe('Alt+D');
    fireEvent.click(screen.getByRole('button', { name: 'はい' }));
    await flush();
    expect(useOrderShortcutStore.getState().bindings).toEqual(DEFAULT_SHORTCUTS);
  });

  it('保存に失敗したら一行で言う（画面の設定はそのまま効く）', async () => {
    prefs.put.mockRejectedValueOnce(new Error('500'));
    render(<OrderShortcutSettingsDialog onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'すべての伝票 のキーを消す' }));
    await flush();
    expect(useOrderShortcutStore.getState().bindings.allOrders).toBeNull();
    expect(toastFn.error).toHaveBeenCalledTimes(1);
  });

  it('一行が出ても消えても行の高さは変わらない：行は 40px＋20px の格子・一行の枠は常にある（最高指示 111）', () => {
    expect(css).toMatch(/\.order-shortcuts__row \{[^}]*grid-template-rows: 40px 20px/);
    expect(css).toMatch(/\.order-shortcuts__note \{[^}]*height: 20px/);
    render(<OrderShortcutSettingsDialog onClose={vi.fn()} />);
    for (const id of ['closeFinished', 'dailyLedger', 'cashRefill', 'allOrders', 'drafts', 'inputHistory'])
      expect(note(id)).toBeTruthy();
  });

  it('録っている間のキーは本頁の他の処理へ渡さない（Esc は録るのをやめるだけで窓は閉じない）', () => {
    const onClose = vi.fn();
    const page = vi.fn();
    document.addEventListener('keydown', page);
    try {
      render(<OrderShortcutSettingsDialog onClose={onClose} />);
      fireEvent.click(rec('drafts'));
      fireEvent.keyDown(rec('drafts'), { key: 'F9', code: 'F9' });
      expect(page).not.toHaveBeenCalled();
      fireEvent.click(rec('closeFinished'));
      fireEvent.keyDown(rec('closeFinished'), { key: 'Escape', code: 'Escape' });
      expect(onClose).not.toHaveBeenCalled();
      expect(rec('closeFinished').dataset.tone).toBe('empty');
    } finally {
      document.removeEventListener('keydown', page);
    }
  });
});
