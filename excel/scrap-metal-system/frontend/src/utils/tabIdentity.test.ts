import { describe, expect, it } from 'vitest';
import { buildTabDupMap, plateDetailParts, plateDetailText, tabDupKey, tabIdentityTitle, tabNameFallback } from './tabIdentity';

const tab = (over: Record<string, unknown>) => ({
  id: 'x', plateNo: '', customerName: '', createdAt: 0,
  pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '',
  ...over,
});

describe('plateDetail', () => {
  it('地名・分類・かなを空白で繋ぐ', () => {
    expect(plateDetailText(tab({ pendingPlateRegion: '湘南', pendingPlateClass: '432', pendingPlateKana: 'せ' }))).toBe('湘南 432 せ');
  });
  it('欠けた項目は詰める', () => {
    expect(plateDetailText(tab({ pendingPlateClass: '432' }))).toBe('432');
    expect(plateDetailText(tab({ pendingPlateRegion: ' 品川 ', pendingPlateKana: 'あ' }))).toBe('品川 あ');
    expect(plateDetailText(tab({}))).toBe('');
  });
  it('旧い下書き（項目なし）でも落ちない', () => {
    expect(plateDetailText({})).toBe('');
  });
  it('地名は別に取り出せる（狭い標籤で先に省く）', () => {
    expect(plateDetailParts(tab({ pendingPlateRegion: '湘南', pendingPlateClass: '432', pendingPlateKana: 'せ' })))
      .toEqual({ region: '湘南', rest: '432 せ' });
  });
});

describe('tabNameFallback', () => {
  it('客名があれば出さない（名前の表示は変えない）', () => {
    expect(tabNameFallback(tab({ customerName: '山田', pendingPlateRegion: '湘南' }))).toBe('');
  });
  it('客名が無ければ車牌の詳細', () => {
    expect(tabNameFallback(tab({ pendingPlateRegion: '湘南', pendingPlateClass: '432', pendingPlateKana: 'せ' }))).toBe('湘南 432 せ');
  });
});

describe('tabIdentityTitle', () => {
  it('車号 · 客名', () => {
    expect(tabIdentityTitle(tab({ plateNo: '12', customerName: '山田', pendingPlateRegion: '湘南' }))).toBe('12 · 山田');
  });
  it('客名が無ければ 車号 · 詳細（地名は省かない）', () => {
    expect(tabIdentityTitle(tab({ plateNo: '12', pendingPlateRegion: '湘南', pendingPlateClass: '432', pendingPlateKana: 'せ' }))).toBe('12 · 湘南 432 せ');
  });
  it('車号だけ・何も無し', () => {
    expect(tabIdentityTitle(tab({ plateNo: '12' }))).toBe('12');
    expect(tabIdentityTitle(tab({}))).toBe('');
  });
});

describe('同じ物の番号', () => {
  it('客名が無い同じ「12」2 枚（詳細も同じ）は番号が付く', () => {
    const map = buildTabDupMap([tab({ id: 'a', plateNo: '12', createdAt: 2 }), tab({ id: 'b', plateNo: '12', createdAt: 1 })]);
    expect(map.get('b')).toEqual({ index: 1 });
    expect(map.get('a')).toEqual({ index: 2 });
  });
  it('詳細が違えば別の車＝番号なし（詳細で見分けがつく）', () => {
    const map = buildTabDupMap([
      tab({ id: 'a', plateNo: '12', pendingPlateRegion: '湘南', pendingPlateClass: '432', pendingPlateKana: 'せ' }),
      tab({ id: 'b', plateNo: '12', pendingPlateRegion: '品川', pendingPlateClass: '581', pendingPlateKana: 'あ' }),
    ]);
    expect(map.size).toBe(0);
  });
  it('客名が同じなら車号が違っても従来どおり番号', () => {
    const map = buildTabDupMap([tab({ id: 'a', plateNo: '12', customerName: '山田', createdAt: 1 }), tab({ id: 'b', plateNo: '34', customerName: '山田', createdAt: 2 })]);
    expect(map.get('a')).toEqual({ index: 1 });
    expect(map.get('b')).toEqual({ index: 2 });
  });
  it('客名がある方と無い方は別の組', () => {
    const map = buildTabDupMap([tab({ id: 'a', plateNo: '12', customerName: '山田' }), tab({ id: 'b', plateNo: '12' })]);
    expect(map.size).toBe(0);
  });
  it('客名「12」と車号「12」が鍵で混ざらない', () => {
    expect(tabDupKey(tab({ customerName: '12' }))).not.toBe(tabDupKey(tab({ plateNo: '12' })));
  });
  it('入力前（車号も名前も無い）は数えない', () => {
    expect(buildTabDupMap([tab({ id: 'a' }), tab({ id: 'b' })]).size).toBe(0);
  });
  it('同時刻なら id 順。並べ替えても番号は変わらない', () => {
    const a = tab({ id: 'a', plateNo: '12', createdAt: 5 });
    const b = tab({ id: 'b', plateNo: '12', createdAt: 5 });
    expect(buildTabDupMap([b, a]).get('a')).toEqual({ index: 1 });
    expect(buildTabDupMap([a, b]).get('a')).toEqual({ index: 1 });
  });
});
