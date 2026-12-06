import { describe, expect, it } from 'vitest';
import { showsRegistrationNumber, verdictOf } from './verdict';

/**
 * 画面と CSV が共有する「結果の語彙」。
 *
 * 🔴 いちばん大事な規則: <b>登録が確認できるまで T 番号は 1 文字も見せない</b>。
 * 法人番号 API が返す registrationNumber は「T＋法人番号」の推定であって登録済みの意味ではない。
 * 老板娘はそれを請求書に写す。
 */
describe('verdict', () => {
  it('国税庁の登録状況 → 5 つの語彙', () => {
    expect(verdictOf({ registered: 'yes', nameMismatch: false })).toBe('registered');
    expect(verdictOf({ registered: 'no', nameMismatch: false })).toBe('notRegistered');
    expect(verdictOf({ registered: 'expired', nameMismatch: false })).toBe('expired');
    expect(verdictOf({ registered: 'disposed', nameMismatch: false })).toBe('disposed');
    expect(verdictOf({ registered: 'unknown', nameMismatch: false })).toBe('unknown');
  });

  it('🔴 T 番号を見せてよいのは registered だけ', () => {
    expect(showsRegistrationNumber('registered')).toBe(true);
    for (const v of ['notRegistered', 'expired', 'disposed', 'unknown', 'ambiguous', 'notFound', 'unchecked'] as const) {
      expect(showsRegistrationNumber(v), v).toBe(false);
    }
  });
});
