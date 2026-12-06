import { describe, it, expect } from 'vitest';
import { COLUMN_IDS } from './CustomerManagement';
// 合流の実体は共有ユーティリティ（取引履歴・ナビ並びと同じ 1 本）。
// ここで確かめるのは「顧客管理の実際の列定義で回したときの振る舞い」
import { mergeColumnOrder } from '../utils/columnOrder';

/**
 * 列順の合流。
 *
 * <p>この画面の列順は端末ごとに localStorage で持っている。だから
 * <b>列を 1 本足すと、既に使っている全員の並びに割り込む</b>ことになる。
 * 以前の実装は新しい列を無条件に<b>一番左</b>へ置いていたので、
 * 何年も同じ並びで使ってきた人の目には表が作り替えられたように見えた
 * （しかも直すのは各端末の人）。定義どおりの位置へ差し込む。</p>
 */

describe('前提: 材料が空でない', () => {
  it('列の定義が読めている', () => {
    expect(COLUMN_IDS.length).toBeGreaterThan(5);
    expect(COLUMN_IDS).toContain('idDocument');
  });
});

describe('mergeColumnOrder', () => {
  it('保存された並びをそのまま尊重する（並べ替えた人の設定を壊さない）', () => {
    const saved = [...COLUMN_IDS].reverse();
    expect(mergeColumnOrder(saved, COLUMN_IDS)).toEqual(saved);
  });

  it('🔴 増えた列は「定義上の位置」へ入る（一番左ではない）', () => {
    // 免許証を知らない端末の保存値
    const saved = COLUMN_IDS.filter((id) => id !== 'idDocument');
    const merged = mergeColumnOrder(saved, COLUMN_IDS);

    expect(merged).toHaveLength(COLUMN_IDS.length);
    expect(merged[0]).not.toBe('idDocument');
    // D04 の purchaseTerms 追加後も、現在の定義どおりその直後へ入る。
    expect(merged.indexOf('idDocument')).toBe(merged.indexOf('purchaseTerms') + 1);
    // 他の列の相対順は 1 つも動かない
    expect(merged.filter((id) => id !== 'idDocument')).toEqual(saved);
  });

  it('人が並べ替えたあとでも、増えた列は「定義上の 1 つ前の列」の後ろへ入る', () => {
    const saved = ['name', 'partnerType', 'photo', 'plateNo'];
    const all = ['photo', 'plateNo', 'name', 'partnerType', 'idDocument', 'features'];
    const merged = mergeColumnOrder(saved, all);
    // idDocument は partnerType の後ろ、features はその後ろ
    expect(merged).toEqual(['name', 'partnerType', 'idDocument', 'features', 'photo', 'plateNo']);
  });

  it('前の列が 1 つも残っていなければ先頭へ入る', () => {
    const merged = mergeColumnOrder(['c'], ['a', 'b', 'c']);
    expect(merged).toEqual(['a', 'b', 'c']);
  });

  it('知らない id は落とす（前の版の列名が残っていても表が壊れない）', () => {
    const saved = ['photo', 'weighingCard', 'plateNo'];
    const merged = mergeColumnOrder(saved, COLUMN_IDS);
    expect(merged).not.toContain('weighingCard');
    expect(merged).toHaveLength(COLUMN_IDS.length);
  });

  it('重複した id も 1 本にまとめる', () => {
    const merged = mergeColumnOrder(['photo', 'photo', 'plateNo'], ['photo', 'plateNo', 'name']);
    expect(merged).toEqual(['photo', 'plateNo', 'name']);
  });

  it('壊れた値でも定義どおりの並びを返す（列順が読めないだけで画面を止めない）', () => {
    for (const broken of [null, undefined, 'photo', 42, {}, [1, 2, 3], [null, undefined]]) {
      expect(mergeColumnOrder(broken, COLUMN_IDS), JSON.stringify(broken)).toEqual([...COLUMN_IDS]);
    }
  });

  it('出力は必ず全列ちょうど 1 回ずつ（列が消える／二重に出る事故を塞ぐ）', () => {
    const cases: unknown[] = [
      null,
      [...COLUMN_IDS].reverse(),
      COLUMN_IDS.filter((id) => id !== 'idDocument'),
      ['photo', 'photo', 'unknown'],
      [],
    ];
    for (const saved of cases) {
      const merged = mergeColumnOrder(saved, COLUMN_IDS);
      expect(new Set(merged).size, JSON.stringify(saved)).toBe(COLUMN_IDS.length);
      expect([...merged].sort()).toEqual([...COLUMN_IDS].sort());
    }
  });
});
