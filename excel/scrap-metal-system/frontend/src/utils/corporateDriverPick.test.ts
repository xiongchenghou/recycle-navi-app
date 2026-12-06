import { describe, expect, it } from 'vitest';
import { driverLayout, driverScanned, driverSearch, quickSignState, DRIVER_QUICK_ALL_MAX, DRIVER_SEARCH_MAX } from './corporateDriverPick';
import type { CustomerContact } from '../types';

const c = (id: number, name: string, furigana: string | null, at: string, material?: boolean): CustomerContact => ({
  id, customerId: 9, name, furigana, primary: false, createdAt: '2026-01-01T00:00:00', updatedAt: at, confirmedAt: at,
  counterEvidence: material == null ? null : { frontMaterialLive: material, frontMaterialTest: material },
});
const D = [
  c(1, '木村 修', 'キムラ オサム', '2026-09-05T10:00:00', true),
  c(2, '吉池 礼央', 'ヨシイケ レイオ', '2026-10-07T10:00:00', true),
  c(3, '能條 颯人', 'ノウジョウ ハヤト', '2026-10-05T10:00:00', false),
  c(4, '田代 明', 'タシロ アキラ', '2026-10-03T10:00:00', true),
  c(5, '吉田 剛', 'ヨシダ ツヨシ', '2026-09-28T10:00:00', true),
  c(6, '吉川 恵', 'ヨシカワ メグミ', '2026-09-12T10:00:00'),
];

describe('司機の並べ方（Q-20261008-16 草稿 v2）', () => {
  it('0 人なら新司機だけ（検索なし）', () => {
    expect(driverLayout([])).toEqual({ quick: [], total: 0, searchable: false });
  });
  it(`${DRIVER_QUICK_ALL_MAX} 人以下は全員を最近の順に並べ、検索は出さない`, () => {
    const l = driverLayout(D.slice(0, 3));
    expect(l.quick.map(x => x.id)).toEqual([2, 3, 1]);
    expect(l.searchable).toBe(false);
  });
  it('5 人以上は最近の 3 人＋検索', () => {
    const l = driverLayout(D);
    expect(l.quick.map(x => x.id)).toEqual([2, 3, 4]);
    expect(l.total).toBe(6);
    expect(l.searchable).toBe(true);
  });
  it('別の会社の担当者は混ぜない', () => {
    expect(driverLayout([...D, { ...D[0], id: 99, customerId: 1 }], 9).total).toBe(6);
  });
});

describe('司機の検索', () => {
  it('平仮名でも片仮名でも、氏名でも当たる（入力法を切り替えなくてよい）', () => {
    expect(driverSearch(D, 'よし').items.map(x => x.id)).toEqual([2, 5, 6]);
    expect(driverSearch(D, 'ヨシ').items.map(x => x.id)).toEqual([2, 5, 6]);
    expect(driverSearch(D, '吉池').items.map(x => x.id)).toEqual([2]);
    expect(driverSearch(D, 'よし いけ').items.map(x => x.id)).toEqual([2]);   // 空白は無視
  });
  it(`空の検索は何も出さない／${DRIVER_SEARCH_MAX} 件を超えたら切って知らせる`, () => {
    expect(driverSearch(D, '  ').items).toEqual([]);
    const many = Array.from({ length: 9 }, (_, i) => c(100 + i, `山田 ${i}`, 'ヤマダ', `2026-10-0${i % 9 + 1}T00:00:00`));
    const r = driverSearch(many, 'やまだ');
    expect(r.items).toHaveLength(DRIVER_SEARCH_MAX);
    expect(r.more).toBe(3);
  });
});

describe('「已扫描」の判定', () => {
  it('その会社・その担当者の写しが材料として揃っているときだけ（テストの回はテストの写し）', () => {
    expect(driverScanned(D[1], false)).toBe(true);
    expect(driverScanned(D[2], false)).toBe(false);
    expect(driverScanned(D[5], false)).toBe(false);
    expect(driverScanned({ ...D[1], counterEvidence: { frontMaterialLive: true, frontMaterialTest: false } }, true)).toBe(false);
  });
});

describe('「以公司名签」の押せる条件（現行 CorporateQuickDialog と同じ・灰色なら理由）', () => {
  const ok = { sale: false, locked: false, deviceReady: true, preparing: false, alreadyQuick: false, hasItems: true };
  it('明細があれば押せる', () => { expect(quickSignState(ok)).toEqual({ enabled: true, reasonKey: null }); });
  it.each([
    ['sale', { sale: true }, 'driverPick.quick.reason.sale'],
    ['locked', { locked: true }, 'driverPick.quick.reason.locked'],
    ['device', { deviceReady: false }, 'driverPick.quick.reason.device'],
    ['already', { alreadyQuick: true }, 'driverPick.quick.reason.already'],
    ['noItems', { hasItems: false }, 'driverPick.quick.reason.noItems'],
  ] as const)('%s なら灰色で理由を言う', (_n, change, key) => {
    expect(quickSignState({ ...ok, ...change })).toEqual({ enabled: false, reasonKey: key });
  });
  it('送信中は押せないが理由は言わない（一瞬なので）', () => {
    expect(quickSignState({ ...ok, preparing: true })).toEqual({ enabled: false, reasonKey: null });
  });
});

describe('灰色の理由を釦の副題へ（総司令 10-09・判定 quickSignState は変えない）', async () => {
  const { quickSubKey } = await import('./corporateDriverPick');
  it('押せないときは理由ごとの短い一言、押せるときは従来の副題', () => {
    expect(quickSubKey({ enabled: false, reasonKey: 'driverPick.quick.reason.noItems' })).toBe('driverPick.quick.short.noItems');
    expect(quickSubKey({ enabled: false, reasonKey: 'driverPick.quick.reason.device' })).toBe('driverPick.quick.short.device');
    expect(quickSubKey({ enabled: false, reasonKey: 'driverPick.quick.reason.already' })).toBe('driverPick.quick.short.already');
    expect(quickSubKey({ enabled: false, reasonKey: 'driverPick.quick.reason.locked' })).toBe('driverPick.quick.short.locked');
    expect(quickSubKey({ enabled: false, reasonKey: 'driverPick.quick.reason.sale' })).toBe('driverPick.quick.short.sale');
    expect(quickSubKey({ enabled: true, reasonKey: null })).toBe('driverPick.quickSub');
    // 準備中（理由なしの灰色）は副題を変えない
    expect(quickSubKey({ enabled: false, reasonKey: null })).toBe('driverPick.quickSub');
  });
});
