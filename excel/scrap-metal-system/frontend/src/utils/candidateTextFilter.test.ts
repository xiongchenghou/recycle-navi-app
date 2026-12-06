import { describe, expect, it } from 'vitest';
import { candidateMatchesText, candidateTextTokens } from './candidateTextFilter';
import type { Customer } from '../types';

const c = { id: 1, name: '渡邊 一郎', nameKana: 'わたなべいちろう', plateNo: '3', region: '', phone: '080-1643-6137',
  address: '大阪府和泉市〇〇町1-2', usualProduct: 'F線（VA線）', features: '白いトラック', idDocumentNo: '421800898820' } as Customer;
const hit = (q: string) => candidateMatchesText(c, candidateTextTokens(q));

describe('候補の「内容で絞る」（大王 2026-10-13）', () => {
  it('🔴 電話は下何桁でも・ハイフン無しでも', () => {
    expect(hit('6137')).toBe(true);
    expect(hit('080')).toBe(true);
    expect(hit('0801643')).toBe(true);
    expect(hit('9999')).toBe(false);
  });
  it('🔴 空白で区切った語は全部含むこと', () => {
    expect(hit('6137 和泉')).toBe(true);
    expect(hit('6137 堺')).toBe(false);
  });
  it('🔴 名前の空白・全角半角・異体字は同じ字（渡辺一郎 で 渡邊 一郎 が残る）', () => {
    expect(hit('渡辺一郎')).toBe(true);
    expect(hit('渡辺　一郎'.split('　').join(''))).toBe(true);
  });
  it('住所・いつもの品目・特徴・かなでも残る', () => {
    expect(hit('和泉市')).toBe(true);
    expect(hit('VA線')).toBe(true);
    expect(hit('トラック')).toBe(true);
    expect(hit('わたなべ')).toBe(true);
  });
  it('🔴 証明書番号では絞らない', () => {
    expect(hit('421800898820')).toBe(false);
  });
  it('空なら全員', () => {
    expect(hit('   ')).toBe(true);
  });
});

// 大王 2026-11-08 の報告: 車号 8000・湘南 402 ち で候補 9 件、絞り込みに「402」と打つと詳細が未登録の会社だけ残り、
// 候補カードに「湘南 402 ち」と出ている清水さんが消えた。カードの車は過去伝票の車（plateHistory）で、絞り込みが見ていなかった
describe('🔴 車牌詳細で絞る（主档の車・過去伝票の車とも。大王 2026-11-08）', () => {
  const fromHistory = { id: 2, name: '合成 清水', plateNo: '8000', region: '', plateRegion: '', plateClass: '', plateKana: '',
    plateHistory: [{ plateNo: '8000', plateRegion: '湘南', plateClass: '402', plateKana: 'ち', useCount: 3 }] } as Customer;
  const fromMaster = { id: 3, name: '合成 主档', plateNo: '8000', region: '湘南', plateRegion: '湘南', plateClass: '402', plateKana: 'ち' } as Customer;
  const other = { id: 4, name: '合成 別車', plateNo: '8000', region: '', plateRegion: '品川', plateClass: '500', plateKana: 'さ',
    plateHistory: [{ plateNo: '8000', plateRegion: '横浜', plateClass: '300', plateKana: 'あ', useCount: 1 }] } as Customer;
  const match = (cust: Customer, q: string) => candidateMatchesText(cust, candidateTextTokens(q));

  it.each(['402', '湘南', 'ち', '湘南402ち', '湘南 402 ち', '402ち', '湘南402', '４０２', '湘南　４０２　ち'])('過去伝票の車「湘南 402 ち」は「%s」で残る', q => {
    expect(match(fromHistory, q)).toBe(true);
  });
  it.each(['湘南402ち', '402ち', '湘南402', '湘南 402 ち'])('主档の車も続けて書いた「%s」で残る', q => {
    expect(match(fromMaster, q)).toBe(true);
  });
  it.each(['402', '湘南402ち', '湘南', '402ち'])('別の車しか無い客は「%s」で残らない', q => {
    expect(match(other, q)).toBe(false);
  });
  it.each(['402', '湘南402ち', '402ち', 'ち'])('🔴 車号で探して伝票から当たった車（slipPlate＊・大王の 8000 の画面）も「%s」で残る', q => {
    const bySlip = { id: 6, name: '合成 伝票の車', plateNo: '1234', region: '', plateRegion: '足立', plateClass: '300', plateKana: 'あ',
      slipPlateNo: '8000', slipPlateRegion: '湘南', slipPlateClass: '402', slipPlateKana: 'ち' } as Customer;
    expect(match(bySlip, q)).toBe(true);
  });
  // A の #1454 意見 R4: 地名が旧い region 欄にしか無い客（plateRegion 空）も、主档の車として続けて書いた形で当たる
  it('地名が旧い region 欄だけの客も「湘南402」「湘南402ち」で残る', () => {
    const legacy = { id: 7, name: '合成 旧地名', plateNo: '8000', region: '湘南', plateRegion: '', plateClass: '402', plateKana: 'ち' } as Customer;
    expect(match(legacy, '湘南402')).toBe(true);
    expect(match(legacy, '湘南402ち')).toBe(true);
  });
  // A の #1454 意見 R5: 車を全部 1 本につなぐと、前の車の車号と次の車の地名が隣り合って当たってしまう
  it('前の車の車号と次の車の地名はつながない（「8000横浜」では残らない）', () => {
    const twoCars = { id: 8, name: '合成 二台', plateNo: '8000', region: '', plateRegion: '湘南', plateClass: '500', plateKana: 'さ',
      plateHistory: [{ plateNo: '1234', plateRegion: '横浜', plateClass: '300', plateKana: 'あ', useCount: 1 }] } as Customer;
    expect(match(twoCars, '8000横浜')).toBe(false);
    expect(match(twoCars, 'さ8000')).toBe(true);
  });
  it('続けて書いた語は 1 台の車の中で続いていること（主档の地名と過去の車の分類を跨いでつながない）', () => {
    const mixed = { id: 5, name: '合成 跨ぎ', plateNo: '8000', region: '', plateRegion: '湘南', plateClass: '500', plateKana: 'さ',
      plateHistory: [{ plateNo: '8000', plateRegion: '横浜', plateClass: '402', plateKana: 'ち', useCount: 1 }] } as Customer;
    expect(match(mixed, '湘南402')).toBe(false);
    expect(match(mixed, '横浜402ち')).toBe(true);
  });
});
