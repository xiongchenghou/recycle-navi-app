import { describe, it, expect } from 'vitest';
import { customerCategoryFace, CUSTOMER_CATEGORY_FILTER_OPTIONS } from './customerCategory';
import { translate } from '../i18n';

/** 純関数へ渡す訳し手。日本語で引く — 既存の断言（日本語の文案）をそのまま活かすため */
const jt: Parameters<typeof customerCategoryFace>[1] = (key, params) => translate('ja-JP', key, params);
import type { Slip } from '../types';

const s = (over: Partial<Slip> = {}) => over as Slip;

describe('customerCategoryFace', () => {
  it('法人は断定として描く', () => {
    const f = customerCategoryFace(
      s({ customerCategory: 'CORPORATE', customerCategoryCertain: true, customerCategoryBasis: '社名に法人格の表記があります' }),
      jt
    );
    expect(f.label).toBe('history.customerCategory.corporate');
    expect(f.tone).toBe('corporate');
    expect(f.certain).toBe(true);
  });

  it('個人事業主も断定', () => {
    const f = customerCategoryFace(
      s({ customerCategory: 'SOLE_PROPRIETOR', customerCategoryCertain: true, customerCategoryBasis: '登録番号があります' }),
      jt
    );
    expect(f.label).toBe('history.customerCategory.sole');
    expect(f.tone).toBe('sole');
    expect(f.certain).toBe(true);
  });

  it('個人は消去法なので certain=false（9割がここに落ちる）', () => {
    const f = customerCategoryFace(
      s({ customerCategory: 'INDIVIDUAL', customerCategoryCertain: false, customerCategoryBasis: '消去法での判定です' }),
      jt
    );
    expect(f.label).toBe('history.customerCategory.individual');
    expect(f.certain).toBe(false);
  });

  it('ツールチップに必ず「推定」と根拠が入る', () => {
    const f = customerCategoryFace(
      s({ customerCategory: 'CORPORATE', customerCategoryBasis: '社名に法人格の表記があります' }),
      jt
    );
    expect(f.title).toContain('推定');
    expect(f.title).toContain('社名に法人格の表記があります');
  });

  it('根拠が来なくてもツールチップは推定であることを言う', () => {
    const f = customerCategoryFace(s({ customerCategory: 'CORPORATE' }), jt);
    expect(f.title).toContain('推定');
  });

  describe('当時の記録 と 今からの推定 を混ぜない', () => {
    it('控えがある伝票は「取引時点の記録」', () => {
      const f = customerCategoryFace(
        s({ customerCategory: 'INDIVIDUAL', customerCategoryFromSnapshot: true,
            customerCategoryBasis: '取引した時点の記録です' }),
        jt
    );
      expect(f.fromSnapshot).toBe(true);
      expect(f.title).toContain('取引時点の記録');
      expect(f.title).not.toContain('推定');
    });

    it('控えが無い伝票は「推定」で、当時そうだったとは限らないと言う', () => {
      // 荻野さんが会社を作ったあとに過去の伝票を見た場合がこれ。
      // ここで断定すると、個人と取引した事実が消える。
      const f = customerCategoryFace(
        s({ customerCategory: 'CORPORATE', customerCategoryFromSnapshot: false }),
        jt
    );
      expect(f.fromSnapshot).toBe(false);
      expect(f.title).toContain('推定');
      expect(f.title).toContain('当時この区分だったとは限りません');
    });

    it('フラグが来なければ推定側に倒す（控えだと偽らない）', () => {
      expect(customerCategoryFace(s({ customerCategory: 'CORPORATE' }), jt).fromSnapshot).toBe(false);
      expect(customerCategoryFace(
        s({ customerCategory: 'CORPORATE', customerCategoryFromSnapshot: null }),
        jt
    ).fromSnapshot).toBe(false);
    });

    it('区分が無いときは控え扱いにしない', () => {
      expect(customerCategoryFace(s({ customerCategoryFromSnapshot: true }), jt).fromSnapshot).toBe(false);
    });
  });

  describe('分からないときに個人へ倒さない', () => {
    it('区分が無ければ「—」', () => {
      expect(customerCategoryFace(s({}), jt).label).toBe('—');
      expect(customerCategoryFace(s({ customerCategory: null }), jt).label).toBe('—');
      expect(customerCategoryFace(s({ customerCategory: undefined }), jt).label).toBe('—');
    });

    it('知らない値が来ても「—」（後端が新しい区分を足しても個人に化けない）', () => {
      expect(customerCategoryFace(s({ customerCategory: 'NPO' as never }), jt).label).toBe('—');
    });

    it('「—」は断定ではない', () => {
      const f = customerCategoryFace(s({}), jt);
      expect(f.certain).toBe(false);
      expect(f.tone).toBe('unknown');
      expect(f.title).toContain('判定できません');
    });
  });

  it('certain が未指定なら断定側に倒す（古い後端との互換）', () => {
    expect(customerCategoryFace(s({ customerCategory: 'CORPORATE' }), jt).certain).toBe(true);
  });
});

describe('CUSTOMER_CATEGORY_FILTER_OPTIONS', () => {
  it('全顧客区分 + 3 区分', () => {
    expect(CUSTOMER_CATEGORY_FILTER_OPTIONS.map((o) => o.value)).toEqual([
      '', 'CORPORATE', 'SOLE_PROPRIETOR', 'INDIVIDUAL',
    ]);
  });
});
