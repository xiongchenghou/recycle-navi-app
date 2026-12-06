import { describe, it, expect } from 'vitest';
import {
  shouldSkipClearConfirm,
  shouldShowClearConfirm,
  CLEAR_UNDO_DURATION_MS,
} from './clearConfirm';

describe('shouldSkipClearConfirm — 明示的に true のときだけ省略する', () => {
  it('true なら省略してよい', () => {
    expect(shouldSkipClearConfirm(true)).toBe(true);
  });

  it('false なら出す', () => {
    expect(shouldSkipClearConfirm(false)).toBe(false);
  });

  it('未設定なら出す（既定は安全側）', () => {
    expect(shouldSkipClearConfirm(undefined)).toBe(false);
    expect(shouldSkipClearConfirm(null)).toBe(false);
  });
});

describe('⚠️ 壊れた値は全部「出す」側へ倒す', () => {
  // persist に version も migrate も無いので、古い版や手書きの値が残り続ける。
  // クリアは取り消せないので、判断が付かないときは必ず確認を出す。
  it.each([
    ['文字列 true', 'true'],
    ['文字列 false', 'false'],
    ['文字列 1', '1'],
    ['数値 1', 1],
    ['数値 0', 0],
    ['空文字', ''],
    ['空オブジェクト', {}],
    ['配列', []],
    ['オブジェクト', { skip: true }],
    ['NaN', NaN],
  ])('%s は省略しない', (_name, raw) => {
    expect(shouldSkipClearConfirm(raw)).toBe(false);
    expect(shouldShowClearConfirm(raw)).toBe(true);
  });
});

describe('shouldShowClearConfirm — 裏返しが一致している', () => {
  it.each([true, false, undefined, null, 'true', 1, {}])('%s で両者が矛盾しない', (raw) => {
    expect(shouldShowClearConfirm(raw)).toBe(!shouldSkipClearConfirm(raw));
  });
});

describe('取り消しトーストの表示時間', () => {
  it('既定の4秒より長い — 押す間が要る', () => {
    expect(CLEAR_UNDO_DURATION_MS).toBeGreaterThan(4000);
  });
});
