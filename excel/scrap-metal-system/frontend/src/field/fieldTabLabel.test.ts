import { describe, expect, it } from 'vitest';
import { decodeFieldSnapshot } from '../utils/fieldSharedWorkSnapshot';
import { fiveMeasurementSnapshotFixture } from '../utils/fieldSharedWorkSnapshot.fixtures';
import { tabFromSnapshot, type FieldTab } from './fieldModel';
import { circledNumber, plateDetailCandidates, sameVehicleNumbers } from './fieldTabLabel';

type T = Pick<FieldTab, 'key' | 'workId' | 'vehicleNo' | 'plate' | 'createdOrder'>;
const plate = (region = '', plateClass = '', kana = '') => ({ region, plateClass, kana });
const t = (key: string, vehicleNo: string, p = plate(), createdOrder: string | null = null, workId: string | null = key): T =>
  ({ key, workId, vehicleNo, plate: p, createdOrder });

describe('同車号の ①②（1.1 の規則・大王 10-24 甲）', () => {
  it('車号も車牌詳細も同じタブが 2 枚以上のときだけ番号を振る', () => {
    const m = sameVehicleNumbers([t('a', '12'), t('b', '12'), t('c', '56')]);
    expect(m.get('a')).toBe(1);
    expect(m.get('b')).toBe(2);
    expect(m.has('c')).toBe(false);
  });
  it('詳細が違えば別の組（番号なし）・詳細が同じなら同じ組（同じ車の 2 回目）', () => {
    const m = sameVehicleNumbers([t('a', '12', plate('湘南', '432', 'せ')), t('b', '12'), t('c', '12', plate('湘南', '432', 'せ'))]);
    expect(m.has('b')).toBe(false);
    expect([m.get('a'), m.get('c')]).toEqual([1, 2]);
  });
  it('🔴 かなだけ違っても別の車（番号なし）（A 変異 GRP-NO-KANA）', () => {
    const m = sameVehicleNumbers([t('a', '12', plate('湘南', '432', 'せ')), t('b', '12', plate('湘南', '432', 'す'))]);
    expect(m.size).toBe(0);
  });
  it('前後の空白は無視して組にする', () => {
    const m = sameVehicleNumbers([t('a', ' 12', plate('湘南 ', '432', 'せ')), t('b', '12', plate('湘南', ' 432', 'せ '))]);
    expect([m.get('a'), m.get('b')]).toEqual([1, 2]);
  });
  it('先に作った方が ①（並び順ではなく作成順）・作成順が無い／同じなら作業 ID の辞書順', () => {
    const m = sameVehicleNumbers([t('a', '12', plate(), '2026-10-24#000007'), t('b', '12', plate(), '2026-10-24#000003')]);
    expect([m.get('b'), m.get('a')]).toEqual([1, 2]);
    const n = sameVehicleNumbers([t('x', '12', plate(), null, 'w-2'), t('y', '12', plate(), null, 'w-1')]);
    expect([n.get('y'), n.get('x')]).toEqual([1, 2]);
    const o = sameVehicleNumbers([t('x', '12', plate(), '2026-10-24#000001', 'w-9'), t('y', '12', plate(), '2026-10-24#000001', 'w-3')]);
    expect([o.get('y'), o.get('x')]).toEqual([1, 2]);
  });
  it('作成順が分かるタブが先・分からないタブ（まだ作業 ID が無い）は後', () => {
    const m = sameVehicleNumbers([t('new', '12', plate(), null, null), t('old', '12', plate(), '2026-10-24#000002')]);
    expect([m.get('old'), m.get('new')]).toEqual([1, 2]);
  });
  it('🔴 作成順の無いタブは、作業 ID の辞書順が先でも、作成順のあるタブより後（A 変異 NULL-FIRST）', () => {
    const tabs = [t('a', '12', plate(), null, 'a-1'), t('m', '12', plate(), '2026-10-24#000002', 'z-9'), t('b', '12', plate(), null, 'a-2'), t('n', '12', plate(), '2026-10-24#000001', 'z-8')];
    for (const order of [tabs, [...tabs].reverse()]) {
      const m = sameVehicleNumbers(order);
      expect(['n', 'm', 'a', 'b'].map((k) => m.get(k))).toEqual([1, 2, 3, 4]);
    }
  });
  it('前の日の来場は今日より先', () => {
    const m = sameVehicleNumbers([t('a', '12', plate(), '2026-10-24#000001'), t('b', '12', plate(), '2026-10-23#000099')]);
    expect([m.get('b'), m.get('a')]).toEqual([1, 2]);
  });
  it('組から 1 枚抜ければ番号を振り直す（残り 1 枚なら番号なし）', () => {
    const three = [t('a', '12', plate(), '2026-10-24#000001'), t('b', '12', plate(), '2026-10-24#000002'), t('c', '12', plate(), '2026-10-24#000003')];
    const rest = sameVehicleNumbers(three.filter((x) => x.key !== 'a'));
    expect([rest.get('b'), rest.get('c')]).toEqual([1, 2]);
    expect(sameVehicleNumbers(three.slice(0, 1)).size).toBe(0);
  });
  it('丸数字は ①〜⑳、それより大きいと (21)', () => {
    expect(circledNumber(1)).toBe('①');
    expect(circledNumber(2)).toBe('②');
    expect(circledNumber(20)).toBe('⑳');
    expect(circledNumber(21)).toBe('(21)');
  });
});

describe('車牌詳細の候補（入らなければ地名→かなの順に省く）', () => {
  it('全文 → 地名なし → かなも無し', () => {
    expect(plateDetailCandidates(plate('湘南', '432', 'せ'))).toEqual(['湘南 432 せ', '432 せ', '432']);
  });
  it('空の欄は飛ばし、同じ候補は 1 回だけ', () => {
    expect(plateDetailCandidates(plate('', '432', 'せ'))).toEqual(['432 せ', '432']);
    expect(plateDetailCandidates(plate('湘南', '', ''))).toEqual(['湘南']);
    expect(plateDetailCandidates(plate('湘南', '', 'せ'))).toEqual(['湘南 せ', 'せ']);
    expect(plateDetailCandidates(plate(' ', ' ', ''))).toEqual([]);
  });
  it('🔴 かなも地名・分類と同じく前後の空白を落とす（A 変異 CAND-NOTRIM）', () => {
    expect(plateDetailCandidates(plate('湘南', '432', ' せ '))).toEqual(['湘南 432 せ', '432 せ', '432']);
    expect(plateDetailCandidates(plate('', '', ' せ '))).toEqual(['せ']);
  });
});

describe('スナップショット → タブの作成順', () => {
  it('呼出日＋呼出番号を作成順にする（番号は桁を揃えて文字列で比べられる）', () => {
    const tab = tabFromSnapshot(decodeFieldSnapshot(fiveMeasurementSnapshotFixture()), () => 'x', null, null);
    expect(tab.createdOrder).toBe('2026-10-03#000001');
  });
});
