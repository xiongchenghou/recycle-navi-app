// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { CLEAR_TAB_EVENT, clearTabBlock, isClearShortcut, requestClearTab } from './clearTabSignal';

const key = (over: Partial<KeyboardEvent> & { composing?: boolean }) => ({ key: 'Backspace', ctrlKey: true, shiftKey: true, metaKey: false, altKey: false, isComposing: false, keyCode: 8, ...over }) as KeyboardEvent;

describe('「本単をクリア」の合図とショートカット（Q-28）', () => {
  it('Ctrl+Shift+Backspace だけがショートカット。⌘（Mac の Chrome は ⌘+Shift+Delete が閲覧履歴の削除）・Alt 付き・Shift 無し・変換中は対象外', () => {
    expect(isClearShortcut(key({}))).toBe(true);
    expect(isClearShortcut(key({ metaKey: true, ctrlKey: false }))).toBe(false);
    expect(isClearShortcut(key({ altKey: true }))).toBe(false);
    expect(isClearShortcut(key({ shiftKey: false }))).toBe(false);
    expect(isClearShortcut(key({ key: 'Delete' }))).toBe(false);
    expect(isClearShortcut(key({ isComposing: true }))).toBe(false);
    expect(isClearShortcut(key({ keyCode: 229 }))).toBe(false);
  });
  it('requestClearTab は対象タブの id を載せた合図を window へ流す', () => {
    const seen = vi.fn();
    const on = (e: Event) => seen((e as CustomEvent<{ tabId: string }>).detail.tabId);
    window.addEventListener(CLEAR_TAB_EVENT, on);
    requestClearTab('tab-7');
    window.removeEventListener(CLEAR_TAB_EVENT, on);
    expect(seen).toHaveBeenCalledWith('tab-7');
  });
});

describe('クリアできない状態の判定（ロック中・保存中）', () => {
  const tab = (over: Record<string, unknown>) => ({ slipStatus: 'INPUTTING', saving: false, ...over }) as never;
  it('印刷済・記帳済・作廃（ロック）と保存中はクリアできず、理由が返る。入力中は null', () => {
    expect(clearTabBlock(tab({}))).toBeNull();
    expect(clearTabBlock(tab({ slipStatus: 'VOID' }))).toBe('locked');
    expect(clearTabBlock(tab({ slipStatus: 'LEDGER_CONFIRMED' }))).toBe('locked');
    expect(clearTabBlock(tab({ saving: true }))).toBe('saving');
    expect(clearTabBlock(undefined)).toBe('locked');
  });
});
