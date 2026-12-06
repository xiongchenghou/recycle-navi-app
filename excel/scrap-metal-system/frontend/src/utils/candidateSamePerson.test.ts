import { describe, it, expect } from 'vitest';
import { likelySamePersonPartners } from './candidateSamePerson';
import type { Customer } from '../types';

function c(id: number, name: string, opts: Partial<Customer> = {}): Customer {
  return { id, name, plateNo: '13', region: '', ...opts } as Customer;
}

describe('likelySamePersonPartners — 候補の「同じ方？」', () => {
  it('🔴 同じ車号で 姓だけ と その姓の全名 は互いに相手になる（大王 10-12 截图の形）', () => {
    const m = likelySamePersonPartners([c(1, '合成'), c(2, '合成 海斗'), c(3, '別人 和貴', { plateNo: '7' })]);
    expect(m.get(1)?.id).toBe(2);
    expect(m.get(2)?.id).toBe(1);
    expect(m.has(3)).toBe(false);
  });

  it('🔴 異体字は同じ方（大王 2026-10-11「异体字＝同一人」）: 渡辺 と 渡邉 謙成・髙橋 と 高橋 一郎 は当てる', () => {
    expect(likelySamePersonPartners([c(1, '渡辺'), c(2, '渡邉 謙成')]).get(1)?.id).toBe(2);
    expect(likelySamePersonPartners([c(1, '髙橋'), c(2, '高橋 一郎')]).get(1)?.id).toBe(2);
  });

  it('語の境界: 林 と 林田 太郎 は当てない', () => {
    expect(likelySamePersonPartners([c(1, '林'), c(2, '林田 太郎')]).size).toBe(0);
  });

  it('車号が違えば名前だけでは当てない／0 号（徒歩）は車号の一致に数えない', () => {
    expect(likelySamePersonPartners([c(1, '合成'), c(2, '合成 海斗', { plateNo: '14' })]).size).toBe(0);
    expect(likelySamePersonPartners([c(1, '合成', { plateNo: '0' }), c(2, '合成 海斗', { plateNo: '0' })]).size).toBe(0);
  });

  it('同じ車号でも名前が違う家族（同姓・別名）は当てない', () => {
    expect(likelySamePersonPartners([c(1, '合成 一郎'), c(2, '合成 海斗')]).size).toBe(0);
  });

  it('証明書番号が同じなら車号・名前が違っても当てる（空は数えない）', () => {
    const m = likelySamePersonPartners([c(1, '合成 太郎', { idDocumentNo: '1234 5678', plateNo: '1' }), c(2, '合成太郎', { idDocumentNo: '12345678', plateNo: '2' })]);
    expect(m.get(1)?.id).toBe(2);
    expect(likelySamePersonPartners([c(1, 'A', { idDocumentNo: '' }), c(2, 'B', { idDocumentNo: '' })]).size).toBe(0);
  });

  it('法人は対象外（個人と法人はまとめない）', () => {
    expect(likelySamePersonPartners([c(1, '合成'), c(2, '合成 海斗', { customerKind: 'CORPORATE' })]).size).toBe(0);
    expect(likelySamePersonPartners([c(1, '株式会社合成', { idDocumentNo: '9' }), c(2, '合成 海斗', { idDocumentNo: '9' })]).size).toBe(0);
  });
});
