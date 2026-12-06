import { describe, it, expect } from 'vitest';
import { sanitizeCollapsedAreas, toggleCollapsedArea, holdsCurrentPath } from './navGroups';

describe('sanitizeCollapsedAreas — 壊れた値は「全部開いた状態」へ倒す', () => {
  it.each([
    ['null', null], ['undefined', undefined], ['数値', 3], ['文字列', 'daily'],
    ['オブジェクト', { daily: true }], ['真偽値', true],
  ])('%s → 空（＝全部開く）', (_l, raw) => {
    expect(sanitizeCollapsedAreas(raw)).toEqual([]);
  });

  it('知らない値は捨てるが、知っている値は残る（空配列で素通りしないこと）', () => {
    expect(sanitizeCollapsedAreas(['daily', 'nope', 42, 'settings'])).toEqual(['daily', 'settings']);
  });

  it('重複は落ち、並びは既定の順に正規化される', () => {
    expect(sanitizeCollapsedAreas(['settings', 'daily', 'settings'])).toEqual(['daily', 'settings']);
  });

  it('⭐ 全部畳んだ値も受け付ける（畳めること自体は正当）', () => {
    expect(sanitizeCollapsedAreas(['daily', 'management', 'settings']))
      .toEqual(['daily', 'management', 'settings']);
  });
});

describe('toggleCollapsedArea', () => {
  it('入っていなければ足す', () => {
    expect(toggleCollapsedArea([], 'management')).toEqual(['management']);
  });
  it('入っていれば外す', () => {
    expect(toggleCollapsedArea(['daily', 'management'], 'daily')).toEqual(['management']);
  });
  it('元の配列を変更しない', () => {
    const before = ['daily'] as const;
    toggleCollapsedArea(before, 'settings');
    expect(before).toEqual(['daily']);
  });
});

describe('holdsCurrentPath — 畳んだ先に現在地があるか', () => {
  const items = [{ to: '/cash' }, { to: '/ledger' }];

  it('完全一致で見つかる', () => {
    expect(holdsCurrentPath(items, '/cash')).toBe(true);
  });
  it('配下のパスでも見つかる', () => {
    expect(holdsCurrentPath(items, '/ledger/2026-08')).toBe(true);
  });
  it('⭐ 前方一致だけで誤判定しない（/cash が /cashier を掴まない）', () => {
    expect(holdsCurrentPath(items, '/cashier')).toBe(false);
  });
  it('無関係なパスでは false', () => {
    expect(holdsCurrentPath(items, '/history')).toBe(false);
  });
  it('空の集合では常に false', () => {
    expect(holdsCurrentPath([], '/cash')).toBe(false);
  });
});
