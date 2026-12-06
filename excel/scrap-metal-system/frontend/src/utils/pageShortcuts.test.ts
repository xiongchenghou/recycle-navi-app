import { describe, expect, it } from 'vitest';
import {
  assignPageCombo, emptyPageBindings, pageActionFor, pageHolderOf, parsePageBindings, serializePageBindings,
  type PageShortcutSpec,
} from './pageShortcuts';
import { STORE_AGENT_SHORTCUTS, shortcutTargetRow } from './storeAgentShortcuts';
import type { StoreAgentRow } from '../api/storeAgents';

const spec = STORE_AGENT_SHORTCUTS as PageShortcutSpec<'add' | 'save' | 'move' | 'copy' | 'revoke'>;
const key = (k: string, mods: Partial<{ ctrlKey: boolean; altKey: boolean; shiftKey: boolean }> = {}) =>
  ({ key: k, code: /^[a-z]$/i.test(k) ? `Key${k.toUpperCase()}` : k, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods });

describe('開単頁の外の快捷键（共通の帳面）', () => {
  it('既定は全部未設定（裁定 234: 勝手に決めない）', () => {
    expect(Object.values(emptyPageBindings(spec)).every(v => v === null)).toBe(true);
  });

  it('読む: 録れないキー・重複・知らない操作は捨てる', () => {
    const b = parsePageBindings(spec, { bindings: { add: 'Ctrl+Alt+N', save: 'Ctrl+C', move: 'Ctrl+Alt+N', evil: 'F2', copy: false } });
    expect(b).toEqual({ add: 'Ctrl+Alt+N', save: null, move: null, copy: null, revoke: null });
    expect(parsePageBindings(spec, null)).toEqual(emptyPageBindings(spec));
  });

  it('保存の形: 未設定は false（null だと後端で鍵ごと消える）', () => {
    const b = assignPageCombo(spec, emptyPageBindings(spec), 'add', 'F7');
    expect(serializePageBindings(spec, b)).toEqual({ version: 1, bindings: { add: 'F7', save: false, move: false, copy: false, revoke: false } });
  });

  it('録る: 同じキーを持つ別の操作から移る・外せる', () => {
    let b = assignPageCombo(spec, emptyPageBindings(spec), 'add', 'F7');
    expect(pageHolderOf(spec, b, 'F7', 'save')).toBe('add');
    b = assignPageCombo(spec, b, 'save', 'F7');
    expect(b.add).toBeNull();
    expect(b.save).toBe('F7');
    expect(assignPageCombo(spec, b, 'save', null).save).toBeNull();
  });

  it('押されたキー → 操作（修飾キーの違いは別のキー）', () => {
    const b = assignPageCombo(spec, emptyPageBindings(spec), 'move', 'Ctrl+Alt+M');
    expect(pageActionFor(spec, b, key('m', { ctrlKey: true, altKey: true }))).toBe('move');
    expect(pageActionFor(spec, b, key('m', { ctrlKey: true }))).toBeNull();
  });
});

describe('店舗アプリ: 1 台ごとの操作の行き先', () => {
  const row = (id: string, status = 'ACTIVE') => ({ id, name: id, status, online: true }) as StoreAgentRow;
  it('焦点のある札に効く・停止済みには効かない', () => {
    expect(shortcutTargetRow([row('a'), row('b')], 'b')?.id).toBe('b');
    expect(shortcutTargetRow([row('a'), row('b', 'REVOKED')], 'b')).toBeNull();
  });
  it('焦点が無ければ使える PC が 1 台のときだけ・2 台以上なら何もしない', () => {
    expect(shortcutTargetRow([row('a'), row('b', 'REVOKED')], null)?.id).toBe('a');
    expect(shortcutTargetRow([row('a'), row('b')], null)).toBeNull();
  });
});
