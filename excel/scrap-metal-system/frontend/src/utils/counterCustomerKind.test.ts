import { describe, expect, it } from 'vitest';
import { COMPANY_LIKE_WORDS, counterCustomerKind, counterKindChoice, counterKindGate, looksLikeCompany } from './counterCustomerKind';

/** 開単の「個人／法人／その他」（大王 2026-10-14）。設計の「各場合」表をそのまま釘付けにする */
describe('counterCustomerKind: 既定の決まり方', () => {
  it('車号だけの新しいお客様 → 個人', () => {
    expect(counterCustomerKind({ choice: null, customerId: null })).toBe('INDIVIDUAL');
  });
  it('新しいお客様で名前に法人格（後端の判定）→ 法人', () => {
    expect(counterCustomerKind({ choice: null, customerId: null, nameGuess: 'CORPORATE' })).toBe('CORPORATE');
  });
  it('新しいお客様で後端が個人事業主と言っても、選ばれていなければ個人（名前だけでは屋号と言えない）', () => {
    expect(counterCustomerKind({ choice: null, customerId: null, nameGuess: 'SOLE_PROPRIETOR' })).toBe('INDIVIDUAL');
  });
  it('老客は 人の設定 ?? 後端の推定', () => {
    expect(counterCustomerKind({ choice: null, customerId: 7, stored: 'SOLE_PROPRIETOR', inferred: 'CORPORATE' })).toBe('SOLE_PROPRIETOR');
    expect(counterCustomerKind({ choice: null, customerId: 7, stored: null, inferred: 'CORPORATE' })).toBe('CORPORATE');
  });
  it('老客の状態がまだ読めていなければ null（送る直前に読み直す・個人へ落とさない）', () => {
    expect(counterCustomerKind({ choice: null, customerId: 7 })).toBeNull();
  });
  it('手で選んだら主档・名前より優先', () => {
    expect(counterCustomerKind({ choice: 'INDIVIDUAL', customerId: 7, stored: 'CORPORATE' })).toBe('INDIVIDUAL');
    expect(counterCustomerKind({ choice: 'CORPORATE', customerId: null })).toBe('CORPORATE');
  });
});

describe('counterKindChoice: 別の客へ持ち越さない', () => {
  const choice = { kind: 'CORPORATE' as const, customerId: null, resetAt: 1 };
  it('同じ顧客・同じ reset なら有効', () => {
    expect(counterKindChoice({ customerId: null, counterResetAt: 1, customerKindChoice: choice })).toBe('CORPORATE');
  });
  it('顧客が変わった・新規（reset）を押した → 無効', () => {
    expect(counterKindChoice({ customerId: 9, counterResetAt: 1, customerKindChoice: choice })).toBeNull();
    expect(counterKindChoice({ customerId: null, counterResetAt: 2, customerKindChoice: choice })).toBeNull();
  });
});

describe('counterKindGate: 裁定 Q1=a', () => {
  it('法人で客户名が空 → 渡せない（赤）', () => {
    expect(counterKindGate('CORPORATE', '  ')).toEqual({ blocked: true, hint: 'corporateNeedsName' });
  });
  it('法人で名前に法人格が無い → 黄色の注意だけ・渡せる', () => {
    expect(counterKindGate('CORPORATE', '鈴木商店', 'INDIVIDUAL')).toEqual({ blocked: false, hint: 'corporateNoMark' });
  });
  it('法人で名前に法人格あり・判定が取れない → 何も出さない', () => {
    expect(counterKindGate('CORPORATE', 'リバー株式会社', 'CORPORATE')).toEqual({ blocked: false, hint: null });
    expect(counterKindGate('CORPORATE', 'リバー', undefined)).toEqual({ blocked: false, hint: null });
  });
  it('個人・その他は名前が空でも渡せる', () => {
    expect(counterKindGate('INDIVIDUAL', '')).toEqual({ blocked: false, hint: null });
    expect(counterKindGate('SOLE_PROPRIETOR', '')).toEqual({ blocked: false, hint: null });
  });
});

/** 🔴 「法人ですか？」（大王 2026-10-18 問答卡・草稿 UmQNi4YfF2v4iySVtmRgiE v1 の A 版）。名前が会社らしいときだけ黄色で一行・押せば法人。止めない */
describe('counterKindGate: 会社らしい名前の新しいお客様に「法人ですか？」', () => {
  const fresh = { choice: null, customerId: null };
  it('🔴 新しいお客様「山田商事」・区分を選んでいない → 出す（止めない）', () => {
    expect(counterKindGate('INDIVIDUAL', '山田商事', 'INDIVIDUAL', fresh)).toEqual({ blocked: false, hint: 'maybeCorporate' });
  });
  it('個人の名前「山田 太郎」には出さない', () => {
    expect(counterKindGate('INDIVIDUAL', '山田 太郎', 'INDIVIDUAL', fresh).hint).toBeNull();
  });
  it('名前が空（車号だけ）には出さない', () => {
    expect(counterKindGate('INDIVIDUAL', '', undefined, fresh).hint).toBeNull();
    expect(counterKindGate('INDIVIDUAL', '  ', 'INDIVIDUAL', fresh).hint).toBeNull();
  });
  it('名前に法人格「株式会社X商事」→ 後端が法人と判定して既定が法人。「法人ですか？」は出さない', () => {
    expect(counterKindGate('CORPORATE', '株式会社X商事', 'CORPORATE', fresh).hint).toBeNull();
  });
  it('老客（主档あり）には出さない', () => {
    expect(counterKindGate('INDIVIDUAL', '山田商事', 'INDIVIDUAL', { choice: null, customerId: 7 }).hint).toBeNull();
  });
  it('操作員がこの便で「法人」「個人」「その他」を手で選んでいれば出さない', () => {
    expect(counterKindGate('CORPORATE', '山田商事', 'INDIVIDUAL', { choice: 'CORPORATE', customerId: null }).hint).toBe('corporateNoMark');
    expect(counterKindGate('INDIVIDUAL', '山田商事', 'INDIVIDUAL', { choice: 'INDIVIDUAL', customerId: null }).hint).toBeNull();
    expect(counterKindGate('SOLE_PROPRIETOR', '山田商事', 'INDIVIDUAL', { choice: 'SOLE_PROPRIETOR', customerId: null }).hint).toBeNull();
  });
  it('名前の判定が取れていない（未取得・失敗）ときは出さない —— 宁可错了也不能挡营业', () => {
    expect(counterKindGate('INDIVIDUAL', '山田商事', undefined, fresh).hint).toBeNull();
  });
  it('後端が名前を法人と判定していれば出さない（区分が個人として渡されてきても）—— 法人格の有る名前に「法人ですか？」と聞かない', () => {
    expect(counterKindGate('INDIVIDUAL', '山田商事', 'CORPORATE', fresh).hint).toBeNull();
  });
  it('文脈を渡さない呼び方（送る直前の門）は今までどおり —— 「法人ですか？」は門に関係しない', () => {
    expect(counterKindGate('INDIVIDUAL', '山田商事', 'INDIVIDUAL')).toEqual({ blocked: false, hint: null });
  });
});

describe('COMPANY_LIKE_WORDS: 会社らしい字様は 1 か所（大王 2026-10-18 問答卡「两版合起来」）', () => {
  it('🔴 決めた 20 語そのまま（足すときはここと一緒に）', () => {
    expect([...COMPANY_LIKE_WORDS]).toEqual(['商事', '商店', '商会', '工業', '工業所', '興業', '産業', '物産', '運送', '運輸',
      '建設', '工務店', '設備', '電気', '鉄工', '金属', '製作所', '産商', 'リサイクル', '組']);
  });
  it('どの語も、名前のどこに在っても会社らしいと見る', () => {
    for (const w of COMPANY_LIKE_WORDS) expect(looksLikeCompany(`架空${w}`)).toBe(true);
    expect(looksLikeCompany('山田 太郎')).toBe(false);
    expect(looksLikeCompany('')).toBe(false);
  });
});
