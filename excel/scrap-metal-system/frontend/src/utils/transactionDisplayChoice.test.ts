import { describe, expect, it } from 'vitest';
import { resolveTransactionDisplayChoice, type TransactionDisplayDraft } from './transactionDisplayChoice';

// A coupled name/address selection, automatic fallback, or overwriting sources must fail these checks.
const sources = Object.freeze({
  registered: Object.freeze({ name: '合成 旧登録名', address: '合成 旧住所' }),
  confirmed: Object.freeze({ name: '合成 本人確認名', address: '合成 本人確認住所' }),
});
const draft = (nameChoice: TransactionDisplayDraft['nameChoice'], addressChoice: TransactionDisplayDraft['addressChoice']) => ({
  nameChoice, addressChoice, customName: '  合成 手入力名  ', customAddress: ' 合成 手入力住所 ',
});

describe('本次伝票の氏名・住所選択', () => {
  it.each([
    ['REGISTERED', 'REGISTERED', '合成 旧登録名', '合成 旧住所'],
    ['REGISTERED', 'CONFIRMED', '合成 旧登録名', '合成 本人確認住所'],
    ['REGISTERED', 'CUSTOM', '合成 旧登録名', '合成 手入力住所'],
    ['CONFIRMED', 'REGISTERED', '合成 本人確認名', '合成 旧住所'],
    ['CONFIRMED', 'CONFIRMED', '合成 本人確認名', '合成 本人確認住所'],
    ['CONFIRMED', 'CUSTOM', '合成 本人確認名', '合成 手入力住所'],
    ['CUSTOM', 'REGISTERED', '合成 手入力名', '合成 旧住所'],
    ['CUSTOM', 'CONFIRMED', '合成 手入力名', '合成 本人確認住所'],
    ['CUSTOM', 'CUSTOM', '合成 手入力名', '合成 手入力住所'],
  ] as const)('%s / %s は独立した最終値になる', (nameChoice, addressChoice, name, address) => {
    expect(resolveTransactionDisplayChoice(sources, draft(nameChoice, addressChoice))).toEqual({
      nameChoice, addressChoice, name, address,
    });
    expect(sources.registered).toEqual({ name: '合成 旧登録名', address: '合成 旧住所' });
    expect(sources.confirmed).toEqual({ name: '合成 本人確認名', address: '合成 本人確認住所' });
  });

  it('未選択を自動で旧名や本人資料に決めない', () => {
    expect(resolveTransactionDisplayChoice(sources, draft(null, 'CONFIRMED'))).toBeNull();
    expect(resolveTransactionDisplayChoice(sources, draft('REGISTERED', null))).toBeNull();
  });

  it('選択先が空のとき、別の住所で成功させない', () => {
    expect(resolveTransactionDisplayChoice({ ...sources, registered: { ...sources.registered, address: null } }, draft('CUSTOM', 'REGISTERED'))).toBeNull();
    expect(resolveTransactionDisplayChoice(sources, { ...draft('CUSTOM', 'CUSTOM'), customName: '　 ' })).toBeNull();
    expect(resolveTransactionDisplayChoice(sources, { ...draft('CUSTOM', 'CUSTOM'), customAddress: ' ' })).toBeNull();
  });
});

import { sameSourcesSelection } from './transactionDisplayChoice';
describe('sameSourcesSelection', () => {
  const src = (rn: string, ra: string | null, cn: string, ca: string | null) =>
    ({ registered: { name: rn, address: ra }, confirmed: { name: cn, address: ca } });
  it('空白・全半角だけの違いは同じ → 登録資料をそのまま使う', () => {
    expect(sameSourcesSelection(src('井口 太郎', '東京都港区1-2-3', '井口　太郎', '東京都港区１-２-３')))
      .toEqual({ nameChoice: 'REGISTERED', addressChoice: 'REGISTERED', name: '井口 太郎', address: '東京都港区1-2-3' });
  });
  it('空白の数が違うだけでも同じ（空白は全て取り除いて比べる）', () => {
    expect(sameSourcesSelection(src('井口太郎', '東京都港区1-2-3', '井口 太郎', '東京都 港区 1-2-3')))
      .toMatchObject({ nameChoice: 'REGISTERED', name: '井口太郎' });
  });
  it('姓名が違う・住所が違うなら選ばせる（null）', () => {
    expect(sameSourcesSelection(src('井口', '東京都港区1', '井上', '東京都港区1'))).toBeNull();
    expect(sameSourcesSelection(src('井口', '東京都港区1', '井口', '東京都港区2'))).toBeNull();
  });
  it('住所が空・null は null（同じ空を「同じ」にしない）', () => {
    expect(sameSourcesSelection(src('井口', null, '井口', null))).toBeNull();
    expect(sameSourcesSelection(src('井口', '  ', '井口', ''))).toBeNull();
  });
});

import { sameAddressKey } from './transactionDisplayChoice';
describe('sameAddressKey', () => {
  it('空白・全半角だけの違いは同じ・空は同じにしない', () => {
    expect(sameAddressKey('東京都港区１-２-３', '東京都 港区1-2-3')).toBe(true);
    expect(sameAddressKey('東京都港区1', '東京都港区2')).toBe(false);
    expect(sameAddressKey('', '')).toBe(false);
    expect(sameAddressKey(null, undefined)).toBe(false);
  });
});

import { defaultDisplaySelection } from './transactionDisplayChoice';
describe('defaultDisplaySelection（大王 2026-10-08「都按扫描证件上来，直接覆盖」）', () => {
  const src = (rn: string, ra: string | null, cn: string, ca: string | null) =>
    ({ registered: { name: rn, address: ra }, confirmed: { name: cn, address: ca } });
  it('同じでも今回の証明書の表記を使う', () => {
    expect(defaultDisplaySelection(src('井口 太郎', '東京都港区1-2-3', '井口　太郎', '東京都港区１-２-３')))
      .toEqual({ nameChoice: 'CONFIRMED', addressChoice: 'CONFIRMED', name: '井口　太郎', address: '東京都港区１-２-３' });
  });
  it('住所だけ違う（実例: 席 竜友）→ 姓名も住所も今回の証明書', () => {
    expect(defaultDisplaySelection(src('席 竜友', '神奈川県横浜市旧住所1', '席 竜友', '神奈川県横浜市泉区上飯田町2827-4')))
      .toEqual({ nameChoice: 'CONFIRMED', addressChoice: 'CONFIRMED', name: '席 竜友', address: '神奈川県横浜市泉区上飯田町2827-4' });
  });
  it('姓名が違っても今回の証明書の姓名で覆う', () => {
    expect(defaultDisplaySelection(src('井口', '東京都港区1', '井上 次郎', '東京都港区9')))
      .toEqual({ nameChoice: 'CONFIRMED', addressChoice: 'CONFIRMED', name: '井上 次郎', address: '東京都港区9' });
  });
  it('今回の値が空の項目だけ登録の値', () => {
    expect(defaultDisplaySelection(src('井口', '東京都港区1', '井口 太郎', null)))
      .toEqual({ nameChoice: 'CONFIRMED', addressChoice: 'REGISTERED', name: '井口 太郎', address: '東京都港区1' });
    expect(defaultDisplaySelection(src('井口', '東京都港区1', '  ', '新住所')))
      .toEqual({ nameChoice: 'REGISTERED', addressChoice: 'CONFIRMED', name: '井口', address: '新住所' });
  });
  it('どちらの住所も空・どちらの姓名も空なら決めない（null＝手で入れるしかない）', () => {
    expect(defaultDisplaySelection(src('井口', null, '井口', ' '))).toBeNull();
    expect(defaultDisplaySelection(src(' ', '東京都港区1', '', '東京都港区1'))).toBeNull();
  });
});

import { selectionFromValues } from './transactionDisplayChoice';
describe('selectionFromValues（選んだ後に欄を直した操作員の値を優先）', () => {
  const sources = { registered: { name: '席 竜友', address: '旧住所1' }, confirmed: { name: '席 竜友', address: '新住所2' } };
  it('今回の証明書と同じ値は CONFIRMED、登録と同じ値は REGISTERED（出所側の表記で）', () => {
    expect(selectionFromValues(sources, '席　竜友', '旧住所１')).toEqual({ nameChoice: 'CONFIRMED', name: '席 竜友', addressChoice: 'REGISTERED', address: '旧住所1' });
  });
  it('どちらとも違えば手入力として残す', () => {
    expect(selectionFromValues(sources, '席 竜友（代理）', '新住所2')).toEqual({ nameChoice: 'CUSTOM', name: '席 竜友（代理）', addressChoice: 'CONFIRMED', address: '新住所2' });
  });
  it('空なら null', () => {
    expect(selectionFromValues(sources, ' ', '新住所2')).toBeNull();
    expect(selectionFromValues(sources, '席 竜友', null)).toBeNull();
  });
});
