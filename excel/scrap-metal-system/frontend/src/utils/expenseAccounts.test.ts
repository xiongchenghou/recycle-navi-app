import { describe, it, expect } from 'vitest';
import {
  EXPENSE_MAJOR_CATEGORIES,
  ACCOUNT_CATEGORY_STYLES,
  DEFAULT_ACCOUNT_STYLE,
  accountCategoryStyle,
  groupAccountsByMajorCategory,
  majorCategoryOptions,
  formatClassifySummary,
  currentYearMonth,
} from './expenseAccounts';
import type { ExpenseAccount } from '../types';

function acc(p: Partial<ExpenseAccount> & { id: number }): ExpenseAccount {
  return {
    code: `C${p.id}`,
    majorCategory: 'その他',
    name: `科目${p.id}`,
    sortOrder: 0,
    isActive: true,
    isFallback: false,
    ...p,
  };
}

// ========== groupAccountsByMajorCategory ==========

describe('groupAccountsByMajorCategory — 大分類グルーピング', () => {
  it('大分類ごとにまとめる', () => {
    const groups = groupAccountsByMajorCategory([
      acc({ id: 1, majorCategory: '車両・交通' }),
      acc({ id: 2, majorCategory: '重機・機械・工具' }),
      acc({ id: 3, majorCategory: '車両・交通' }),
    ]);
    expect(groups).toHaveLength(2);
    expect(groups.map((g) => g.majorCategory)).toEqual(['車両・交通', '重機・機械・工具']);
    expect(groups[0].accounts.map((a) => a.id)).toEqual([1, 3]);
    expect(groups[1].accounts.map((a) => a.id)).toEqual([2]);
  });

  it('グループ順は正典リスト（EXPENSE_MAJOR_CATEGORIES）の順', () => {
    const groups = groupAccountsByMajorCategory([
      acc({ id: 1, majorCategory: '税金・保険・行政' }),
      acc({ id: 2, majorCategory: '事務所・事務用品' }),
      acc({ id: 3, majorCategory: '重機・機械・工具' }),
    ]);
    expect(groups.map((g) => g.majorCategory)).toEqual(['重機・機械・工具', '事務所・事務用品', '税金・保険・行政']);
  });

  it('未知の大分類は正典分類の後ろに初出順で並ぶ', () => {
    const groups = groupAccountsByMajorCategory([
      acc({ id: 1, majorCategory: '謎分類B' }),
      acc({ id: 2, majorCategory: '謎分類A' }),
      acc({ id: 3, majorCategory: '重機・機械・工具' }),
    ]);
    expect(groups.map((g) => g.majorCategory)).toEqual(['重機・機械・工具', '謎分類B', '謎分類A']);
  });

  it('大分類が空文字/空白なら「その他」に寄せる', () => {
    const groups = groupAccountsByMajorCategory([
      acc({ id: 1, majorCategory: '' }),
      acc({ id: 2, majorCategory: '   ' }),
      acc({ id: 3, majorCategory: 'その他' }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].majorCategory).toBe('その他');
    expect(groups[0].accounts).toHaveLength(3);
  });

  it('グループ内は sortOrder 昇順', () => {
    const groups = groupAccountsByMajorCategory([
      acc({ id: 1, majorCategory: '車両・交通', sortOrder: 30 }),
      acc({ id: 2, majorCategory: '車両・交通', sortOrder: 10 }),
      acc({ id: 3, majorCategory: '車両・交通', sortOrder: 20 }),
    ]);
    expect(groups[0].accounts.map((a) => a.id)).toEqual([2, 3, 1]);
  });

  it('sortOrder 同値なら code 昇順（数値込みの自然順）', () => {
    const groups = groupAccountsByMajorCategory([
      acc({ id: 1, majorCategory: '車両・交通', sortOrder: 10, code: '520' }),
      acc({ id: 2, majorCategory: '車両・交通', sortOrder: 10, code: '61' }),
      acc({ id: 3, majorCategory: '車両・交通', sortOrder: 10, code: '100' }),
    ]);
    expect(groups[0].accounts.map((a) => a.code)).toEqual(['61', '100', '520']);
  });

  it('空配列 → 空配列（グループを捏造しない）', () => {
    expect(groupAccountsByMajorCategory([])).toEqual([]);
  });

  it('入力配列を破壊しない', () => {
    const input = [
      acc({ id: 1, majorCategory: '車両・交通', sortOrder: 30 }),
      acc({ id: 2, majorCategory: '車両・交通', sortOrder: 10 }),
    ];
    groupAccountsByMajorCategory(input);
    expect(input.map((a) => a.id)).toEqual([1, 2]);
  });
});

// ========== majorCategoryOptions ==========

describe('majorCategoryOptions — 大分類セレクトの選択肢', () => {
  it('データが無くても正典 10 分類を返す', () => {
    const options = majorCategoryOptions([]);
    expect(options).toEqual([...EXPENSE_MAJOR_CATEGORIES]);
    expect(options).toHaveLength(10);
  });

  it('データ側にしかない分類は末尾に追加される', () => {
    const options = majorCategoryOptions([acc({ id: 1, majorCategory: '外注費' })]);
    expect(options[options.length - 1]).toBe('外注費');
  });

  it('重複した未知分類は 1 回だけ', () => {
    const options = majorCategoryOptions([
      acc({ id: 1, majorCategory: '外注費' }),
      acc({ id: 2, majorCategory: '外注費' }),
    ]);
    expect(options.filter((o) => o === '外注費')).toHaveLength(1);
  });

  it('正典分類は重複追加されない', () => {
    const options = majorCategoryOptions([acc({ id: 1, majorCategory: '重機・機械・工具' })]);
    expect(options).toHaveLength(10);
  });
});

// ========== formatClassifySummary ==========

describe('formatClassifySummary — 一括分類の結果メッセージ', () => {
  it('分類済み・未分類の件数を含む', () => {
    expect(
      formatClassifySummary({ classified: 42, unmatched: 3, unmatchedSamples: [] })
    ).toBe('42件を分類しました（未分類 3件）');
  });

  it('全件分類できた場合も未分類 0 件を明示する', () => {
    expect(
      formatClassifySummary({ classified: 5, unmatched: 0, unmatchedSamples: [] })
    ).toBe('5件を分類しました（未分類 0件）');
  });
});

// ========== currentYearMonth ==========

describe('currentYearMonth — 年月ピッカー既定値', () => {
  it('YYYY-MM 形式（月はゼロ埋め）', () => {
    expect(currentYearMonth(new Date(2026, 6, 30))).toBe('2026-07');
  });

  it('1 月もゼロ埋めされる', () => {
    expect(currentYearMonth(new Date(2026, 0, 5))).toBe('2026-01');
  });

  it('12 月はゼロ埋めしない', () => {
    expect(currentYearMonth(new Date(2025, 11, 31))).toBe('2025-12');
  });
});


// ========== ACCOUNT_CATEGORY_STYLES(科目ピッカーの分類スタイル) ==========

describe('ACCOUNT_CATEGORY_STYLES — 分類カードの見た目', () => {
  it('正典 10 分類すべてに定義がある(片方だけ増やすと分類頭が灰色に落ちる)', () => {
    for (const cat of EXPENSE_MAJOR_CATEGORIES) {
      expect(ACCOUNT_CATEGORY_STYLES[cat], `${cat} のスタイルが未定義`).toBeDefined();
    }
  });

  it('各スタイルは icon と gradient 2 色を持つ', () => {
    for (const [cat, style] of Object.entries(ACCOUNT_CATEGORY_STYLES)) {
      expect(style.icon.length, `${cat} の icon`).toBeGreaterThan(0);
      expect(style.gradient, `${cat} の gradient`).toHaveLength(2);
      for (const c of style.gradient) {
        expect(c, `${cat} の色`).toMatch(/^#[0-9a-f]{6}$/i);
      }
    }
  });

  it('未知の大分類は既定スタイルに落ちる(壊れない)', () => {
    expect(accountCategoryStyle('存在しない分類')).toEqual(DEFAULT_ACCOUNT_STYLE);
    expect(accountCategoryStyle('車両・交通').icon).toBe('🚚');
  });
});
