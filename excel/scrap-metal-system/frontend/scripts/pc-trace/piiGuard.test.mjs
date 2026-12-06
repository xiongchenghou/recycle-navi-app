import { describe, it, expect } from 'vitest';
import { checkString, PII_MAX_STR } from './piiGuard.mjs';

describe('checkString（客の資料の門）', () => {
  it('普通の説明文は通る', () => { expect(() => checkString('開単頁 › 合計区（幅 1032）', 'x')).not.toThrow(); });
  it('電話・全角電話・10 桁・メールは投げる', () => {
    for (const v of ['090-1234-5678', '０３－１２３４－５６７８', '1234567890', 'a@b.co', 'ａ＠ｂ．ｃｏ']) {
      expect(() => checkString(v, 'x')).toThrow();
    }
  });
  it(`${PII_MAX_STR} 字まで`, () => {
    expect(() => checkString('あ'.repeat(PII_MAX_STR), 'x')).not.toThrow();
    expect(() => checkString('あ'.repeat(PII_MAX_STR + 1), 'x')).toThrow();
  });
  it('fail を渡せばそれが呼ばれる', () => {
    const msgs = [];
    checkString('090-1234-5678', 'p', (m) => msgs.push(m));
    expect(msgs).toEqual(['p に電話番号様式']);
  });
});
