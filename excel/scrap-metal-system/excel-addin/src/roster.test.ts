import { describe, expect, it } from 'vitest';
import { buildRoster, plateHits } from './roster';

const list = [
  { id: 1, name: '甲工業', plateNo: '1111', region: '大阪', salesTaxRate: 8 },
  { id: 2, name: '乙', plateNo: ' 2222 ', region: '' },
  { id: 3, name: '丙（車号なし）', plateNo: '' },
  { id: 4, name: '丁（0 号）', plateNo: '0' },
];

describe('断網用の手元名簿（档案の車号 ＋ 伝票で使った別の車号）', () => {
  const roster = buildRoster(list, [
    { plateNo: '1112', customerId: 1 }, // 甲の 2 台目
    { plateNo: '1111', customerId: 1 }, // 档案と同じ → 重ねない
    { plateNo: '3333', customerId: 3 }, // 档案に車号の無い客も伝票の車号で引ける
    { plateNo: '2222', customerId: 1 }, // 乙の車を甲も使った → 同じ車号に 2 人（撞号）
    { plateNo: '9999', customerId: 99 }, // 名簿に居ない客（休眠など）は出さない
  ]);
  it('別の車号からも客が引ける', () => {
    expect(plateHits(roster, '1112').map((c) => c.id)).toEqual([1]);
    expect(plateHits(roster, '3333').map((c) => c.name)).toEqual(['丙（車号なし）']);
  });
  it('档案と同じ組は 1 行・0 号と空は入れない・知らない客は出さない', () => {
    expect(plateHits(roster, '1111')).toHaveLength(1);
    expect(plateHits(roster, '0')).toHaveLength(0);
    expect(plateHits(roster, '9999')).toHaveLength(0);
  });
  it('同じ車号に 2 人なら 2 人とも（名前で選ばせる）', () => {
    expect(plateHits(roster, '2222').map((c) => c.id).sort()).toEqual([1, 2]);
  });
  it('販売税率も持つ（断網でも外税の率が合う）', () => {
    expect(plateHits(roster, '1112')[0].salesTaxRate).toBe(8);
    expect(plateHits(roster, '2222').find((c) => c.id === 2)!.salesTaxRate).toBeNull();
  });
  it('伝票の車号が取れなかった時は档案の車号だけ（今まで通り）', () => {
    expect(buildRoster(list, []).map((c) => c.plateNo)).toEqual(['1111', '2222']);
  });
});
