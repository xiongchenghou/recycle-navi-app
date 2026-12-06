import { describe, expect, it } from 'vitest';
import type { CustomerContact } from '../types';
import {
  DRIVER_ABSENT_DAYS, DRIVER_WALL_COLS, driverWall, faceCrop, faceCropStyle, initialOf, isLongAbsent, wallKey, wallNumber,
} from './driverFaceWall';

/** 大王 2026-11-24「看脸选人」: 顔の一覧の判断（畳む・番号・キー・顔の切り出し） */
const today = new Date('2026-11-24T12:00:00+09:00');
function c(id: number, name: string, furigana: string, lastVisitDate?: string, extra: Partial<CustomerContact> = {}): CustomerContact {
  return { id, customerId: 9, name, furigana, primary: false, createdAt: '2026-01-01T00:00:00', updatedAt: '2026-01-01T00:00:00',
    ...(lastVisitDate ? { manage: { lastVisitDate } } : {}), ...extra } as CustomerContact;
}
const a = c(1, '架空 一郎', 'カクウ イチロウ', '2026-11-20');
const b = c(2, '試験 二郎', 'シケン ジロウ', '2026-06-01');
const old = c(3, '昔日 三郎', 'セキジツ サブロウ', '2025-01-01');
const ordered = [a, b, old];

describe('isLongAbsent（180 日以上来ていない人を畳む）', () => {
  it('🔴 180 日ちょうどで畳み、179 日は畳まない', () => {
    const d = (days: number) => { const t = new Date(today.getTime() - days * 86_400_000); return t.toISOString(); };
    expect(DRIVER_ABSENT_DAYS).toBe(180);
    expect(isLongAbsent(c(1, 'x', '', d(180)), today)).toBe(true);
    expect(isLongAbsent(c(1, 'x', '', d(179)), today)).toBe(false);
  });
  it('★前回この車の人は何日来ていなくても畳まない', () => {
    expect(isLongAbsent(old, today)).toBe(true);
    expect(isLongAbsent(old, today, 3)).toBe(false);
  });
  it('来場の記録が無い人は登録・確認の新しい方で数える（作ったばかりの人を畳まない）。日付が読めなければ畳まない', () => {
    expect(isLongAbsent(c(5, 'x', '', undefined, { createdAt: '2026-11-23T00:00:00', updatedAt: '2026-11-23T00:00:00' }), today)).toBe(false);
    expect(isLongAbsent(c(5, 'x', '', undefined, { createdAt: '2024-01-01T00:00:00', updatedAt: '2024-01-01T00:00:00' }), today)).toBe(true);
    expect(isLongAbsent(c(5, 'x', '', undefined, { createdAt: '', updatedAt: '' }), today)).toBe(false);
  });
});

describe('driverWall（格子の中身）', () => {
  it('文字が無ければ畳む。開いたときだけ下に続く。並びは受け取った順のまま', () => {
    const w = driverWall(ordered, '', today);
    expect(w.recent.map(x => x.id)).toEqual([1, 2]);
    expect(w.absent.map(x => x.id)).toEqual([3]);
    expect(w.visible.map(x => x.id)).toEqual([1, 2]);
    expect(driverWall(ordered, '', today, { showAbsent: true }).visible.map(x => x.id)).toEqual([1, 2, 3]);
    expect(driverWall([b, a], '', today).recent.map(x => x.id)).toEqual([2, 1]);
  });
  it('🔴 文字で絞ると畳まずに全員から探す（ひらがなで片仮名のふりがなにも当たる）', () => {
    const w = driverWall(ordered, 'せきじつ', today);
    expect(w.visible.map(x => x.id)).toEqual([3]);
    expect(w.absent).toEqual([]);
    expect(driverWall(ordered, '架空', today).visible.map(x => x.id)).toEqual([1]);
  });
  it('当たらなければ noMatch。名簿そのものが 0 人なら noMatch ではない（別の空の顔）', () => {
    expect(driverWall(ordered, 'ぞぞぞ', today).noMatch).toBe(true);
    expect(driverWall([], 'ぞぞぞ', today).noMatch).toBe(false);
  });
  it('★の人は畳んだ段へ行かない', () => {
    expect(driverWall(ordered, '', today, { lastContactId: 3 }).recent.map(x => x.id)).toEqual([1, 2, 3]);
  });
});

describe('wallNumber（番号は見えている順の先頭 9 人）', () => {
  it('1 から振り、10 人目以降と居ない人は null', () => {
    const many = Array.from({ length: 11 }, (_, i) => c(i + 1, `x${i}`, ''));
    expect(wallNumber(many, 1)).toBe(1);
    expect(wallNumber(many, 9)).toBe(9);
    expect(wallNumber(many, 10)).toBeNull();
    expect(wallNumber(many, 99)).toBeNull();
  });
});

describe('wallKey（窓の中のキー）', () => {
  const k = (key: string, extra: Record<string, unknown> = {}) => ({ key, from: 'search' as const, ...extra });
  it('🔴 検索欄と顔の札以外（名簿を管理・新規・畳んだ段の釦）のキーは取らない（Codex #1866）', () => {
    expect(wallKey(k('Enter', { from: 'other' }), 2, 5)).toBeNull();
    expect(wallKey(k('Enter', { from: 'other' }), -1, 1)).toBeNull();
    expect(wallKey(k('3', { from: 'other' }), -1, 5)).toBeNull();
    expect(wallKey(k('ArrowRight', { from: 'other' }), 0, 5)).toBeNull();
    expect(wallKey(k(' ', { from: 'other' }), 2, 5)).toBeNull();
  });
  it('🔴 札の上の Enter・空白は光っている札に決める（焦点の札ではない・A2 #1866）。検索欄の空白は字として残す', () => {
    expect(wallKey(k('Enter', { from: 'card' }), 2, 5)).toEqual({ kind: 'pick', index: 2 });
    expect(wallKey(k(' ', { from: 'card' }), 2, 5)).toEqual({ kind: 'pick', index: 2 });
    expect(wallKey(k(' ', { from: 'search' }), 2, 5)).toBeNull();
    expect(wallKey(k('ArrowRight', { from: 'card' }), 0, 5)).toEqual({ kind: 'move', to: 1 });
    expect(wallKey(k('3', { from: 'card' }), 0, 5)).toEqual({ kind: 'pick', index: 2 });
  });
  it('数字はその番号の人。見えている人数より大きい数字は何もしない', () => {
    expect(wallKey(k('3'), -1, 5)).toEqual({ kind: 'pick', index: 2 });
    expect(wallKey(k('6'), -1, 5)).toBeNull();
    expect(wallKey(k('0'), -1, 5)).toBeNull();
  });
  it('🔴 変換中（isComposing・229）と Ctrl/Alt/⌘ 付きは取らない', () => {
    expect(wallKey(k('Enter', { isComposing: true }), 0, 5)).toBeNull();
    expect(wallKey(k('1', { keyCode: 229 }), 0, 5)).toBeNull();
    expect(wallKey(k('1', { ctrlKey: true }), 0, 5)).toBeNull();
    expect(wallKey(k('ArrowRight', { metaKey: true }), 0, 5)).toBeNull();
    expect(wallKey(k('1', { altKey: true }), 0, 5)).toBeNull();
  });
  it('まだ選んでいないとき矢印は 1 枚目へ。左右は 1 枚、上下は 1 行（6 枚）', () => {
    expect(DRIVER_WALL_COLS).toBe(6);
    expect(wallKey(k('ArrowDown'), -1, 10)).toEqual({ kind: 'move', to: 0 });
    expect(wallKey(k('ArrowRight'), 0, 10)).toEqual({ kind: 'move', to: 1 });
    expect(wallKey(k('ArrowLeft'), 1, 10)).toEqual({ kind: 'move', to: 0 });
    expect(wallKey(k('ArrowDown'), 1, 10)).toEqual({ kind: 'move', to: 7 });
    expect(wallKey(k('ArrowUp'), 7, 10)).toEqual({ kind: 'move', to: 1 });
  });
  it('端で止まる（回り込まない）。下の行が短いときの ↓ は最後の札へ', () => {
    expect(wallKey(k('ArrowLeft'), 0, 10)).toEqual({ kind: 'move', to: 0 });
    expect(wallKey(k('ArrowRight'), 9, 10)).toEqual({ kind: 'move', to: 9 });
    expect(wallKey(k('ArrowUp'), 2, 10)).toEqual({ kind: 'move', to: 2 });
    expect(wallKey(k('ArrowDown'), 5, 8)).toEqual({ kind: 'move', to: 7 });
    expect(wallKey(k('ArrowDown'), 7, 8)).toEqual({ kind: 'move', to: 7 });
  });
  it('Enter はいまの札。選んでいなければ 1 人しか居ないときだけその人', () => {
    expect(wallKey(k('Enter'), 2, 5)).toEqual({ kind: 'pick', index: 2 });
    expect(wallKey(k('Enter'), -1, 5)).toBeNull();
    expect(wallKey(k('Enter'), -1, 1)).toEqual({ kind: 'pick', index: 0 });
    expect(wallKey(k('Enter'), 0, 0)).toBeNull();
    expect(wallKey(k('a'), 0, 5)).toBeNull();
  });
});

describe('faceCrop（証件の小図から顔の所を正方形で切る）', () => {
  it('🔴 横長のカード（86×54）は右側を切る。切った所は画素で正方形', () => {
    const crop = faceCrop(860, 540);
    expect(crop.kind).toBe('face');
    if (crop.kind !== 'face') return;
    expect(crop.w * 860).toBeCloseTo(crop.h * 540, 5);
    expect(crop.x).toBeGreaterThan(0.5);
    expect(crop.x + crop.w).toBeLessThanOrEqual(1);
    expect(crop.y + crop.h).toBeLessThanOrEqual(1);
  });
  it('比が合わない写し（縦・正方形・余白付き）と大きさが読めない写しは全体', () => {
    expect(faceCrop(600, 800).kind).toBe('whole');
    expect(faceCrop(500, 500).kind).toBe('whole');
    expect(faceCrop(1000, 500).kind).toBe('whole');
    expect(faceCrop(0, 0).kind).toBe('whole');
  });
  it('style は切った所が枠いっぱいになる大きさ・位置。全体なら null', () => {
    const crop = faceCrop(860, 540);
    const s = faceCropStyle(crop)!;
    expect(parseFloat(s.width)).toBeGreaterThan(100);
    expect(parseFloat(s.left)).toBeLessThan(0);
    expect(parseFloat(s.top)).toBeLessThan(0);
    expect(faceCropStyle({ kind: 'whole' })).toBeNull();
  });
});

describe('initialOf', () => {
  it('姓の頭 1 字。空なら ？', () => {
    expect(initialOf('  架空 一郎')).toBe('架');
    expect(initialOf('𠮷田 花子')).toBe('𠮷');
    expect(initialOf('')).toBe('？');
  });
});
