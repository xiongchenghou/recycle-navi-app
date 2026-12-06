import { describe, expect, it } from 'vitest';
import { companyDisplay } from './counterCompanyDisplay';
import slipFormSrc from '../components/SlipForm.tsx?raw';

/** コメントを外す。この仓库はコメントに禁止形そのものが書いてあるので、外さないと誤読する */
function codeOnly(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

describe('companyDisplay（PC が iPad へ送る「会社」の見せ方）', () => {
  it('会社名と主档の会社電話を送る（客は iPad で直せる）。老客に電話をもう一度打たせない（09-25・09-27 裁定）', () => {
    expect(companyDisplay({ name: '架空商事株式会社', phone: '0312345678' }, '手入力の名前'))
      .toEqual({ name: '架空商事株式会社', phone: '0312345678' });
  });

  it('主档の会社名が空ならタブの客名へ落とす。電話が空・空白なら鍵ごと送らない（空文字を送らない）', () => {
    expect(companyDisplay({ name: '', phone: '  ' }, '架空商事')).toEqual({ name: '架空商事' });
    expect(companyDisplay({ name: '架空商事', phone: null }, undefined)).toEqual({ name: '架空商事' });
    expect(companyDisplay(undefined, undefined)).toEqual({});
  });

  it('🔴 会社の住所は送らない（09-29 から出さない裁定）。主档に住所があっても結果に鍵が無い', () => {
    const out = companyDisplay({ name: '架空商事', phone: '0312345678', address: '東京都…' } as never, undefined);
    expect(Object.keys(out).sort()).toEqual(['name', 'phone']);
  });
});

describe('PC の送り手 2 か所はどちらも companyDisplay を通す（片方だけ電話を落とすと明細を送った瞬間に iPad から消える）', () => {
  it('SlipForm の法人の company は 2 か所とも companyDisplay(...) で作る', () => {
    const code = codeOnly(slipFormSrc);
    const uses = code.match(/company:\s*isCorporateCounter\s*\?\s*companyDisplay\(/g) ?? [];
    expect(uses).toHaveLength(2);
    // 手書きの { name: ... } に戻っていない（母数: 旧形が 0 件）
    expect(code.match(/company:\s*isCorporateCounter\s*\?\s*\{/g) ?? []).toHaveLength(0);
  });
});
