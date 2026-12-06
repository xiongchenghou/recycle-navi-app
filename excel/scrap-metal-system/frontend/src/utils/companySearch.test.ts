import { describe, it, expect } from 'vitest';
import type { CompanySearchItem, LegalFormType } from '../api/nta';
import {
  autoAdvance, compareKey, homePlaceOf, itemPlace, kindChar, kindKey, kindOptions, passesKinds, nearness, pageButtons, pageOf, parseLegalName, passesRegOnly,
  placeOptions, rankItems, splitCity, type RegState,
} from './companySearch';

const TYPES: LegalFormType[] = [
  { key: 'KK', full: '株式会社', abbrevs: ['(株)', '㈱'], category: 'COMPANY' },
  { key: 'YK', full: '有限会社', abbrevs: ['(有)', '㈲'], category: 'COMPANY' },
  { key: 'GD', full: '合同会社', abbrevs: ['(同)'], category: 'COMPANY' },
  { key: 'JIGYO_KYO', full: '事業協同組合', abbrevs: [], category: 'UNION' },
  { key: 'KYODO', full: '協同組合', abbrevs: ['(協)'], category: 'UNION' },
];

const it_ = (no: string, o: Partial<CompanySearchItem>): CompanySearchItem => ({
  corporateNumber: no, registrationNumber: `T${no}`, name: '株式会社ソレイユ', closed: false, type: 'KK',
  position: 'PRE', core: 'ソレイユ', match: 'EXACT', prefectureName: '愛知県', cityName: '大府市', ...o,
});

describe('parseLegalName（後端 LegalForm.parse と同じ規則）', () => {
  it.each([
    ['株式会社ソレイユ', 'KK', 'PRE', 'ソレイユ'],
    ['ソレイユ株式会社', 'KK', 'POST', 'ソレイユ'],
    ['（有）山田', 'YK', 'PRE', '山田'],
    ['山田㈲', 'YK', 'POST', '山田'],
    ['愛知金属事業協同組合', 'JIGYO_KYO', 'POST', '愛知金属'],
    ['愛知金属協同組合', 'KYODO', 'POST', '愛知金属'],
    ['ソレイユ', null, null, 'ソレイユ'],
    ['株式会社', null, null, '株式会社'],
  ])('%s', (name, type, position, core) => {
    expect(parseLegalName(TYPES, name)).toEqual({ type, position, core });
  });

  it('compareKey は全半角・ひらがな・中黒を揃える', () => {
    expect(compareKey('ｿﾚｲﾕ')).toBe(compareKey('それいゆ'));
    expect(compareKey('エー・ビー')).toBe('エービー');
  });
});


describe('v7 場所 —— 国税庁の市区を分け、客の住所は分解せずに頭で比べる', () => {
  it.each([
    ['名古屋市南区', '名古屋市', '南区'],
    ['北九州市小倉北区', '北九州市', '小倉北区'],
    ['大田区', '大田区', ''],
    ['四日市市', '四日市市', ''],
    ['愛知郡東郷町', '愛知郡東郷町', ''],
    ['', '', ''],
  ])('splitCity(%s)', (c, city, ward) => {
    expect(splitCity(c)).toEqual({ city, ward });
  });

  it('客の住所: 郵便番号・空白を飛ばして県を読む。県の無い住所は null（推し量らない）', () => {
    expect(homePlaceOf('〒457-0001 愛知県 名古屋市南区〇〇町1-2')).toEqual({ pref: '愛知県', rest: '名古屋市南区〇〇町1-2' });
    expect(homePlaceOf('平塚市1-1')).toBeNull();
    expect(homePlaceOf('')).toBeNull();
  });

  it('近さ: 同じ区 3 > 同じ市で区違い 2 > 同じ県 1 > ほか 0。「四日市市」も市で切り間違えない', () => {
    const home = homePlaceOf('愛知県名古屋市南区〇〇町1');
    expect(nearness({ pref: '愛知県', city: '名古屋市', ward: '南区' }, home)).toBe(3);
    expect(nearness({ pref: '愛知県', city: '名古屋市', ward: '港区' }, home)).toBe(2);
    expect(nearness({ pref: '愛知県', city: '大府市', ward: '' }, home)).toBe(1);
    expect(nearness({ pref: '三重県', city: '四日市市', ward: '' }, home)).toBe(0);
    expect(nearness({ pref: '三重県', city: '四日市市', ward: '' }, homePlaceOf('三重県四日市市諏訪町1'))).toBe(3);
    expect(nearness({ pref: '愛知県', city: '大府市', ward: '' }, null)).toBe(0);
  });
});

describe('v7 並び —— 名前の本体 → 近さ → 登録済み → 種類は最後の同点だけ・閉鎖は最後', () => {
  const home = homePlaceOf('愛知県名古屋市南区〇〇町1');
  const regOf = (x: CompanySearchItem): RegState => (x.corporateNumber === '5' ? 'no' : 'yes');
  const q = parseLegalName(TYPES, '株式会社ミナト商事');

  it('🔴 客が「株式会社」と言っても、南区の「ミナト商事株式会社（後株）」が沖縄の「株式会社ミナト商事」より前', () => {
    const items = [
      it_('1', { name: '株式会社ミナト商事', core: 'ミナト商事', prefectureName: '沖縄県', cityName: '那覇市' }),
      it_('2', { name: 'ミナト商事株式会社', core: 'ミナト商事', position: 'POST', match: 'POSITION_DIFF', prefectureName: '愛知県', cityName: '名古屋市南区' }),
      it_('3', { name: '株式会社ミナト商事', core: 'ミナト商事', prefectureName: '愛知県', cityName: '名古屋市港区' }),
    ];
    expect(rankItems(items, q, home, regOf).map((x) => x.corporateNumber)).toEqual(['2', '3', '1']);
  });

  it('本体が同じ ＞ 旧名称 ＞ 含む（近くても含むは後ろ）。閉鎖は本体が同じでも最後', () => {
    const items = [
      it_('1', { name: '株式会社ミナト商事運輸', core: 'ミナト商事運輸', match: 'PARTIAL', cityName: '名古屋市南区' }),
      it_('2', { name: '株式会社ミナト商事', core: 'ミナト商事', closed: true, cityName: '名古屋市南区' }),
      it_('3', { name: '株式会社サンライズ', oldName: '株式会社ミナト商事', core: 'サンライズ', match: 'OLD_NAME' }),
      it_('4', { name: '株式会社ミナト商事', core: 'ミナト商事', prefectureName: '沖縄県', cityName: '那覇市' }),
    ];
    expect(rankItems(items, q, home, regOf).map((x) => x.corporateNumber)).toEqual(['4', '3', '1', '2']);
  });

  it('同じ近さなら登録済みが先。それも同じなら客の言った種類・前後が先（何も落とさない）', () => {
    const items = [
      it_('5', { name: '株式会社ミナト商事', core: 'ミナト商事', cityName: '名古屋市南区' }),
      it_('6', { name: '有限会社ミナト商事', core: 'ミナト商事', type: 'YK', match: 'TYPE_DIFF', cityName: '名古屋市南区' }),
      it_('7', { name: '株式会社ミナト商事', core: 'ミナト商事', cityName: '名古屋市南区' }),
    ];
    expect(rankItems(items, q, home, regOf).map((x) => x.corporateNumber)).toEqual(['7', '6', '5']);
  });

  it('近さは登録済みより先（A 2026-10-16：near と reg を入れ替えても緑だった）—— 南区の未登録が沖縄の登録済みより前', () => {
    const items = [
      it_('8', { name: '株式会社ミナト商事', core: 'ミナト商事', prefectureName: '沖縄県', cityName: '那覇市' }),
      it_('5', { name: '株式会社ミナト商事', core: 'ミナト商事', cityName: '名古屋市南区' }),
    ];
    expect(regOf(items[0])).toBe('yes');
    expect(regOf(items[1])).toBe('no');
    expect(rankItems(items, q, home, regOf).map((x) => x.corporateNumber)).toEqual(['5', '8']);
  });
});

describe('v7 場所の釦 —— 結果に在る所だけ・件数・客の住所が先頭・1 つなら自動で進む', () => {
  const places = [
    { pref: '愛知県', city: '名古屋市', ward: '南区' },
    { pref: '愛知県', city: '名古屋市', ward: '港区' },
    { pref: '愛知県', city: '大府市', ward: '' },
    { pref: '愛知県', city: '大府市', ward: '' },
    { pref: '岐阜県', city: '岐阜市', ward: '' },
    { pref: '岐阜県', city: '岐阜市', ward: '' },
    { pref: '岐阜県', city: '岐阜市', ward: '' },
  ];
  const home = homePlaceOf('愛知県名古屋市南区1');

  it('県: 客の県が件数に関係なく先頭（緑）、あとは件数順', () => {
    expect(placeOptions(places, [], home)).toEqual([
      { value: '愛知県', count: 4, home: true }, { value: '岐阜県', count: 3, home: false }]);
    expect(placeOptions(places, [], null).map((o) => o.value)).toEqual(['愛知県', '岐阜県']);
  });

  it('県を選ぶと市、市を選ぶと区。区の無い市では区の釦は出ない', () => {
    expect(placeOptions(places, ['愛知県'], home)).toEqual([
      { value: '名古屋市', count: 2, home: true }, { value: '大府市', count: 2, home: false }]);
    expect(placeOptions(places, ['愛知県', '名古屋市'], home).map((o) => [o.value, o.home])).toEqual([['南区', true], ['港区', false]]);
    expect(placeOptions(places, ['愛知県', '大府市'], home)).toEqual([]);
  });

  it('次の段が 1 つだけなら自動で選ぶ（岐阜県 → 岐阜市まで進んで止まる）。2 つ以上なら止まる', () => {
    expect(autoAdvance(places, ['岐阜県'])).toEqual(['岐阜県', '岐阜市']);
    expect(autoAdvance(places, ['愛知県'])).toEqual(['愛知県']);
  });

  it('itemPlace は国税庁の県・市区を 3 段へ', () => {
    expect(itemPlace(it_('1', { prefectureName: '愛知県', cityName: '名古屋市南区' }))).toEqual({ pref: '愛知県', city: '名古屋市', ward: '南区' });
  });
});

describe('登録済みだけ（PR #864 審査の約束を v7 でも守る）', () => {
  it('未登録・閉鎖は外す。まだ照会していない行は落とさない（2 頁目以降の正解を永久に消さない）', () => {
    const regOf = (x: CompanySearchItem): RegState => (x.corporateNumber === '1' ? 'yes' : x.corporateNumber === '2' ? 'no' : 'unknown');
    const items = [it_('1', {}), it_('2', {}), it_('3', {}), it_('4', { closed: true })];
    expect(items.filter((x) => passesRegOnly(x, true, regOf)).map((x) => x.corporateNumber)).toEqual(['1', '3']);
    expect(items.filter((x) => passesRegOnly(x, false, regOf))).toHaveLength(4);
  });
});

describe('種類の釦（大王 10-17: 前株・後株・前有・後有・前合・後合 で絞る）', () => {
  const items = [
    it_('1', {}), it_('2', {}), it_('3', { position: 'POST', name: 'ソレイユ株式会社' }),
    it_('4', { type: 'YK', name: '有限会社ソレイユ' }), it_('5', { type: 'GD', position: 'POST', name: 'ソレイユ合同会社' }),
    it_('6', { type: null, position: null, name: 'ソレイユ', match: 'PARTIAL' }),
  ];
  it('1 字は 株・有・合（合同会社は大王の言い方の「合」）。略号の無い種類は正式名', () => {
    expect(['KK', 'YK', 'GD'].map((k) => kindChar(k, TYPES))).toEqual(['株', '有', '合']);
    expect(kindChar('KYODO', TYPES)).toBe('協');
    expect(kindChar('JIGYO_KYO', TYPES)).toBe('事業協同組合');
  });
  it('件数つき・客の言った種類が先頭・種類なしは最後', () => {
    const opts = kindOptions(items, { type: 'KK', position: 'POST' });
    expect(opts.map((o) => [o.key, o.count, o.said])).toEqual([
      ['POST:KK', 1, true], ['PRE:KK', 2, false], ['PRE:YK', 1, false], ['POST:GD', 1, false], ['', 1, false],
    ]);
  });
  it('押すまで何も落とさない（10-16 の既定）・押したら複数の種類で絞れる', () => {
    expect(items.filter((x) => passesKinds(x, []))).toHaveLength(6);
    expect(items.filter((x) => passesKinds(x, ['PRE:KK', 'POST:KK'])).map((x) => x.corporateNumber)).toEqual(['1', '2', '3']);
    expect(items.filter((x) => passesKinds(x, [''])).map((x) => x.corporateNumber)).toEqual(['6']);
    expect(kindKey({ type: 'KK', position: null })).toBe('');
  });
  it('押してある種類は結果に無くても 0 件で残す —— 地域で消えても外せる（Codex #887 P2）', () => {
    const onlyPreKK = items.filter((x) => x.corporateNumber === '1');
    const opts = kindOptions(onlyPreKK, { type: 'KK', position: 'POST' }, ['PRE:KK', 'POST:GD', '']);
    expect(opts.map((o) => [o.key, o.type, o.position, o.count, o.said])).toEqual([
      ['PRE:KK', 'KK', 'PRE', 1, false], ['POST:GD', 'GD', 'POST', 0, false], ['', null, null, 0, false],
    ]);
    expect(kindOptions(onlyPreKK, { type: 'GD', position: 'POST' }, ['POST:GD'])[0]).toMatchObject({ key: 'POST:GD', count: 0, said: true });
  });
});

describe('頁', () => {
  it('pageOf は範囲外の頁を丸める', () => {
    expect(pageOf([1, 2, 3, 4, 5], 9, 2)).toEqual({ rows: [5], page: 3, pages: 3, from: 4 });
    expect(pageOf([], 1, 20).pages).toBe(1);
  });
  it('7 頁を超えたら 先頭 2・前後・末尾 2 と …', () => {
    expect(pageButtons(5, 10)).toEqual([1, 2, 'gap', 4, 5, 6, 'gap', 9, 10]);
    expect(pageButtons(1, 3)).toEqual([1, 2, 3]);
  });
});
