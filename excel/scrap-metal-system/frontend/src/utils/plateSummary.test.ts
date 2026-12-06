import { describe, it, expect } from 'vitest';
import { plateSummaryCells, plateMissingCount, toggleSummaryOpen } from './plateSummary';
import { PLATE_SLOT_GHOST } from './plateFace';

describe('plateSummaryCells — 4 格', () => {
  it('車牌の読み順で並ぶ（地域 → 分類 → かな → 番号）', () => {
    expect(plateSummaryCells({}).map((c) => c.key))
      .toEqual(['region', 'plateClass', 'plateKana', 'plateNo']);
  });

  it('入っている値をそのまま出す', () => {
    const cells = plateSummaryCells({
      region: '横浜', plateClass: '100', plateKana: 'え', plateNo: '8897',
    });
    expect(cells.map((c) => c.value)).toEqual(['横浜', '100', 'え', '8897']);
    expect(cells.every((c) => c.filled)).toBe(true);
  });

  it('空欄は filled=false で、点線ゴーストの例示を持つ', () => {
    const cells = plateSummaryCells({ plateNo: '8897' });
    const region = cells.find((c) => c.key === 'region')!;
    expect(region.filled).toBe(false);
    expect(region.value).toBe('');
    // 「—」に痩せると「在るのに無いように見える」へ逆戻りする
    expect(region.ghost).toBe(PLATE_SLOT_GHOST.region);
    expect(region.ghost.trim()).not.toBe('');
  });

  it('空白だけの値は入っていない扱い', () => {
    const cells = plateSummaryCells({ region: '   ', plateClass: '' });
    expect(cells.find((c) => c.key === 'region')!.filled).toBe(false);
  });

  it('null / undefined でも落ちない', () => {
    const cells = plateSummaryCells({ region: null, plateClass: undefined, plateNo: '1' });
    expect(cells).toHaveLength(4);
    expect(cells.find((c) => c.key === 'plateNo')!.filled).toBe(true);
  });

  it('見出しはどれも 2 文字（4 格が 375px に並ぶ前提）', () => {
    for (const c of plateSummaryCells({})) {
      expect([...c.label], c.key).toHaveLength(2);
    }
  });
});

describe('plateMissingCount — 補う作業の進み具合', () => {
  it('全部空なら 4', () => {
    expect(plateMissingCount({})).toBe(4);
  });

  it('全部埋まっていれば 0', () => {
    expect(plateMissingCount({
      region: '横浜', plateClass: '100', plateKana: 'え', plateNo: '8897',
    })).toBe(0);
  });

  it('本番でいちばん多い形（車号だけ在る）は 3', () => {
    // 8,932 人中、ナンバー詳細が入っているのは 85 人(1%)。大半がこの形
    expect(plateMissingCount({ plateNo: '8897' })).toBe(3);
  });
});

describe('toggleSummaryOpen — 一度に 1 つだけ', () => {
  it('閉じているものを押すと開く', () => {
    expect(toggleSummaryOpen(null, 'region')).toBe('region');
  });

  it('開いているものを押すと閉じる', () => {
    expect(toggleSummaryOpen('region', 'region')).toBeNull();
  });

  it('別のものを押すと乗り換える（2 つ同時には開かない）', () => {
    expect(toggleSummaryOpen('region', 'plateKana')).toBe('plateKana');
  });

  it('どこから始めても、返るのは 1 つか null だけ', () => {
    const keys = ['region', 'plateClass', 'plateKana', 'plateNo'] as const;
    for (const from of [null, ...keys]) {
      for (const pressed of keys) {
        const r = toggleSummaryOpen(from, pressed);
        expect(r === null || keys.includes(r), `${from} → ${pressed}`).toBe(true);
      }
    }
  });
});
