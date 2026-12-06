import { describe, it, expect } from 'vitest';
import { CUSTOMER_KINDS, customerKindToPayload, resolveCustomerKind } from './customerKind';

/**
 * ⚠️ <b>このファイルに「名前から推定する」テストは無い。</b>推定は後端の
 * `util/CustomerCategoryResolver` ただ 1 つが持っており、前端は結果を使うだけ。
 *
 * <p>2026-09-05、ここに 3 つ目の推定を書きかけて削った —— 私の版は
 * （合）（同）（資）（名）・相互会社・企業組合・農業協同組合を取りこぼし、
 * 個人事業主も当てられなかった。後端は<b>実際の取りこぼし事故から</b>それらを足していた。</p>
 */

describe('resolveCustomerKind — 推定を既定にし、人が上書きできる', () => {
  /**
   * 🔴 見分けられないと、<b>推定が外れているのか人がそう決めたのか</b>誰にも分からない。
   */
  it('人が選んだ値が最優先（出どころは chosen）', () => {
    expect(resolveCustomerKind({ stored: 'INDIVIDUAL', inferred: 'CORPORATE' }))
      .toEqual({ value: 'INDIVIDUAL', source: 'chosen' });
  });

  it('選ばれていなければ後端の推定を出す（出どころは inferred）', () => {
    expect(resolveCustomerKind({ stored: null, inferred: 'CORPORATE' }))
      .toEqual({ value: 'CORPORATE', source: 'inferred' });
  });

  it('推定も来ていなければ未指定（勝手に個人にしない）', () => {
    expect(resolveCustomerKind({})).toEqual({ value: null, source: 'unknown' });
    expect(resolveCustomerKind({ stored: null, inferred: null }))
      .toEqual({ value: null, source: 'unknown' });
  });

  /**
   * ⚠️ 表示だけ通して保存で 400 を食うより、画面が先に「未指定」に見せるほうが
   * 人が直しにいける。
   */
  it('壊れた値は未指定として扱う（推定へ落ちる）', () => {
    expect(resolveCustomerKind({ stored: 'HOUJIN', inferred: 'CORPORATE' }))
      .toEqual({ value: 'CORPORATE', source: 'inferred' });
    expect(resolveCustomerKind({ stored: '', inferred: 'HOUJIN' }))
      .toEqual({ value: null, source: 'unknown' });
  });

  it('大文字小文字と前後の空白は揃える', () => {
    expect(resolveCustomerKind({ stored: ' corporate ' }).source).toBe('chosen');
    expect(resolveCustomerKind({ inferred: ' corporate ' }).source).toBe('inferred');
  });
});

describe('customerKindToPayload — 「推定に任せる」は null で送る', () => {
  it('空・未知の値は null（推定に任せる）', () => {
    expect(customerKindToPayload('')).toBeNull();
    expect(customerKindToPayload(null)).toBeNull();
    expect(customerKindToPayload(undefined)).toBeNull();
    expect(customerKindToPayload('HOUJIN')).toBeNull();
  });

  it('3 値はそのまま', () => {
    for (const kind of CUSTOMER_KINDS) {
      expect(customerKindToPayload(kind)).toBe(kind);
    }
  });

  /** 後端の CHECK 制約 `ck_customers_customer_kind` と同じ 3 値（増減したら両側で直す） */
  it('選択肢は後端の 3 値と一致する', () => {
    expect([...CUSTOMER_KINDS].sort()).toEqual(['CORPORATE', 'INDIVIDUAL', 'SOLE_PROPRIETOR']);
  });
});

/**
 * 🔴 後端はこの 2 欄（根拠・確からしさ）をずっと返していたのに、
 * <b>系のどこにも読み手が居なかった</b>（2026-09-05 実測。「作った物に読み手が居ない」8 本目）。
 *
 * <p>前端に名前は在ったが、実際に読む `customerCategoryFace` は<b>伝票専用</b>で、
 * 身分証の状態応答を渡す場所は 1 つも無かった。<b>名前で grep して
 * 「読まれている」と読むと外す</b>という、この repo が同じ日に 2 回踏んだ形。</p>
 */
describe('推定の根拠と確からしさ — 人が上書きするかどうかを決める材料', () => {
  it('推定のときは根拠をそのまま持ち帰る', () => {
    const v = resolveCustomerKind({
      inferred: 'CORPORATE',
      basis: '社名に法人格の表記があります',
      certain: true,
    });
    expect(v.basis).toBe('社名に法人格の表記があります');
    expect(v.confidence).toBe('certain');
  });

  it('消去法は guess として持ち帰る', () => {
    const v = resolveCustomerKind({
      inferred: 'INDIVIDUAL',
      basis: '法人の表記も登録番号もないため、消去法での判定です',
      certain: false,
    });
    expect(v.confidence).toBe('guess');
  });

  /**
   * 🔴 <b>人が選んだ値の隣に機械の言い訳を添えない。</b>その文は人の選択の説明ではなく
   * <b>社名から機械が導いた別の結論</b>の説明なので、添えると単純に嘘になる
   * （「法人」と選んだ客の下に「消去法での判定です」が出る）。
   */
  it('人が選んだ値には根拠も確からしさも付けない', () => {
    const v = resolveCustomerKind({
      stored: 'CORPORATE',
      inferred: 'INDIVIDUAL',
      basis: '法人の表記も登録番号もないため、消去法での判定です',
      certain: false,
    });
    expect(v.source).toBe('chosen');
    expect(v.basis).toBeUndefined();
    expect(v.confidence).toBeUndefined();
  });

  /**
   * 🔴 後端が真偽を送ってこなかったときに<b>どちらかへ倒さない</b>。
   * `certain` を「無ければ true」と読むと、後端が黙っただけの客に
   * 「確かめた判定です」の顔をさせることになる。
   */
  it('確からしさが来ていなければ、どちらとも言わない', () => {
    const v = resolveCustomerKind({ inferred: 'INDIVIDUAL', basis: 'なにか' });
    expect(v.confidence).toBeUndefined();
    expect(v.basis).toBe('なにか');
  });

  it('根拠が空白だけなら持ち帰らない（空の行を描かせない）', () => {
    expect(resolveCustomerKind({ inferred: 'INDIVIDUAL', basis: '   ' }).basis).toBeUndefined();
    expect(resolveCustomerKind({ inferred: 'INDIVIDUAL', basis: null }).basis).toBeUndefined();
  });

  it('区分そのものが来ていなければ根拠も出さない', () => {
    const v = resolveCustomerKind({ inferred: '', basis: 'なにか', certain: false });
    expect(v.source).toBe('unknown');
    expect(v.basis).toBeUndefined();
    expect(v.confidence).toBeUndefined();
  });
});
