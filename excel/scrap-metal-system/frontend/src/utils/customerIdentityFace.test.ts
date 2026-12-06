import { describe, it, expect } from 'vitest';
import { customerIdentityFace, IDENTITY_FEATURES_SHOWN } from './customerIdentityFace';

describe('customerIdentityFace — 取引履歴の行で客を見分ける材料', () => {
  const linked = {
    customerId: 7,
    customerHasPhoto: false,   // 後端の充填が届いた印
  };

  describe('🔴 材料が届いていないときに「未コピー」と言わない', () => {
    it('後端の充填が落ちた行は idDocument が unknown（赤い札を出さない）', () => {
      // 後端 enrichCustomerFacts は失敗しても一覧を返す（区分も特徴も null のまま）。
      // このとき素朴に「copiedAt が無い＝未コピー」と書くと、充填が落ちた日に
      // <b>全行が赤い「免許証 未」になる</b>。
      const face = customerIdentityFace({ customerId: 7 });   // customerHasPhoto が無い
      expect(face.linked).toBe(true);
      expect(face.factsLoaded).toBe(false);
      expect(face.idDocument).toBe('unknown');
    });

    it('材料が届いていれば、控えが無いことを「未コピー」と言い切る', () => {
      const face = customerIdentityFace({ ...linked });
      expect(face.factsLoaded).toBe(true);
      expect(face.idDocument).toBe('missing');
    });

    it('控えが在れば copied', () => {
      const face = customerIdentityFace({ ...linked, customerIdDocumentCopiedAt: '2026-09-01T10:00:00' });
      expect(face.idDocument).toBe('copied');
    });

    it('顧客が紐付いていない伝票は、何も言わない', () => {
      const face = customerIdentityFace({ customerId: null });
      expect(face.linked).toBe(false);
      expect(face.factsLoaded).toBe(false);
      expect(face.idDocument).toBe('unknown');
      expect(face.photo).toBe('unlinked');
      expect(face.canAddPhoto).toBe(false);
    });
  });

  describe('写真', () => {
    it('在れば has、無ければ none で、その場で足せる', () => {
      expect(customerIdentityFace({ customerId: 7, customerHasPhoto: true }).photo).toBe('has');
      const none = customerIdentityFace({ customerId: 7, customerHasPhoto: false });
      expect(none.photo).toBe('none');
      expect(none.canAddPhoto).toBe(true);
    });

    it('写真が在る顧客には行から足させない（配列ごと上書きして 1 枚失う経路を塞ぐ）', () => {
      expect(customerIdentityFace({ customerId: 7, customerHasPhoto: true }).canAddPhoto).toBe(false);
    });

    it('紐付いていない伝票には撮る先が無いので誘わない', () => {
      expect(customerIdentityFace({ customerId: null, customerHasPhoto: false }).canAddPhoto).toBe(false);
    });
  });

  describe('特徴', () => {
    it('3 つまで出し、超えた分は数で畳む', () => {
      const face = customerIdentityFace({ ...linked, customerFeatures: '白・ダンプ・2t・錆あり・青い荷台' });
      expect(face.features).toEqual(['白', 'ダンプ', '2t']);
      expect(face.features).toHaveLength(IDENTITY_FEATURES_SHOWN);
      expect(face.featuresOverflow).toBe(2);
    });

    it('ちょうど 3 つなら畳まない', () => {
      const face = customerIdentityFace({ ...linked, customerFeatures: '白・ダンプ・2t' });
      expect(face.featuresOverflow).toBe(0);
    });

    it('空なら空配列（行の 2 段目ごと消す判断は呼び出し側）', () => {
      expect(customerIdentityFace({ ...linked, customerFeatures: '' }).features).toEqual([]);
      expect(customerIdentityFace({ ...linked }).features).toEqual([]);
    });

    it('材料が届いていなければ特徴も出さない', () => {
      const face = customerIdentityFace({ customerId: 7, customerFeatures: '白・ダンプ' });
      expect(face.factsLoaded).toBe(false);
      expect(face.features).toEqual([]);
    });
  });

  describe('通算回数', () => {
    it('1 回目は初回', () => {
      expect(customerIdentityFace({ ...linked, customerSeq: 1, customerFirstVisit: true }).seq).toEqual({ kind: 'first' });
    });
    it('🔴 1 回目でも前から主档がある客は初回ではない（first_visit=false → 「1回目」・2026-10-20 総司令）', () => {
      expect(customerIdentityFace({ ...linked, customerSeq: 1, customerFirstVisit: false }).seq).toEqual({ kind: 'nth', n: 1 });
      expect(customerIdentityFace({ ...linked, customerSeq: 1 }).seq).toEqual({ kind: 'nth', n: 1 });
    });
    it('2 回目以降は回数を持つ', () => {
      expect(customerIdentityFace({ ...linked, customerSeq: 6 }).seq).toEqual({ kind: 'nth', n: 6 });
    });
    it('null は unknown（0 回目や初回に化けさせない）', () => {
      expect(customerIdentityFace({ ...linked, customerSeq: null }).seq).toEqual({ kind: 'unknown' });
      expect(customerIdentityFace({ ...linked }).seq).toEqual({ kind: 'unknown' });
    });
  });

  describe('顧客区分の札', () => {
    it('人が選んだ法人は札を出し、出どころは chosen', () => {
      const face = customerIdentityFace({ ...linked, customerKind: 'CORPORATE' });
      expect(face.kindBadge).toBe('CORPORATE');
      expect(face.kindSource).toBe('chosen');
    });

    it('人の申告は機械の推定より強い', () => {
      const face = customerIdentityFace({
        ...linked,
        customerKind: 'SOLE_PROPRIETOR',
        customerCategory: 'CORPORATE',
      });
      expect(face.kindBadge).toBe('SOLE_PROPRIETOR');
      expect(face.kindSource).toBe('chosen');
    });

    it('推定しか無ければ inferred', () => {
      const face = customerIdentityFace({ ...linked, customerCategory: 'CORPORATE', customerCategoryCertain: true });
      expect(face.kindBadge).toBe('CORPORATE');
      expect(face.kindSource).toBe('inferred');
    });

    it('🔴 個人には札を出さない — 大多数が個人なので、全行に灰色の札が並ぶだけになる', () => {
      expect(customerIdentityFace({ ...linked, customerKind: 'INDIVIDUAL' }).kindBadge).toBeNull();
      expect(customerIdentityFace({ ...linked, customerCategory: 'INDIVIDUAL' }).kindBadge).toBeNull();
    });

    it('材料が届いていなければ推定の札も出さない', () => {
      const face = customerIdentityFace({ customerId: 7, customerCategory: 'CORPORATE' });
      expect(face.kindBadge).toBeNull();
    });

    it('壊れた値は札にしない', () => {
      expect(customerIdentityFace({ ...linked, customerKind: 'NOT_A_KIND' }).kindBadge).toBeNull();
    });
  });
});
