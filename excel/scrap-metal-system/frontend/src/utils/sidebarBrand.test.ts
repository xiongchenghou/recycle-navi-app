import { describe, expect, it } from 'vitest';
import { sidebarBrandText } from './sidebarBrand';

const fallback = { name: '金属スクラップ', slogan: '株式会社' };

describe('sidebarBrandText', () => {
  it('会社設定がまだ届いていない間は仮の社名を出さない', () => {
    expect(sidebarBrandText(null, fallback)).toEqual({ name: '', slogan: '' });
  });

  it('会社設定の社名と標語をそのまま出す', () => {
    expect(sidebarBrandText({ companyName: '仁和商事(株)', sloganText: '街の金属を、次の資源へ。' }, fallback))
      .toEqual({ name: '仁和商事(株)', slogan: '街の金属を、次の資源へ。' });
  });

  it('社名が在って標語が空なら、仮の標語を継ぎ足さない', () => {
    expect(sidebarBrandText({ companyName: '仁和商事(株)', sloganText: '' }, fallback))
      .toEqual({ name: '仁和商事(株)', slogan: '' });
    expect(sidebarBrandText({ companyName: '仁和商事(株)' }, fallback))
      .toEqual({ name: '仁和商事(株)', slogan: '' });
  });

  it('届いたが社名が未設定（空・空白だけ）のときだけ仮の名前を使う', () => {
    expect(sidebarBrandText({}, fallback)).toEqual(fallback);
    expect(sidebarBrandText({ companyName: '   ', sloganText: '標語だけ' }, fallback)).toEqual(fallback);
  });
});
