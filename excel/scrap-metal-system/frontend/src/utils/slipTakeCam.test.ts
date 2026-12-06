import { describe, expect, it } from 'vitest';
import { slipCamText, slipCamView, slipTakeIds, takeIdsKey, takePlatePending, usualTareHint, usualTarePlate } from './slipTakeCam';
import type { ScaleHistoryTakePlate } from '../api/scaleHistory';
import type { TruckRow } from './scaleTruckEntry';

const truck = (value: number, takeId?: number) => ({ kind: 'scale' as const, source: 'truck' as const, seq: 1, value, takeId });
const row = (g: number | null, w: number | null, gId?: number, wId?: number): TruckRow => ({
  grossWeight: g == null ? '' : String(g), emptyWeight: w == null ? '' : String(w),
  scaleMarks: { ...(g != null && gId !== undefined ? { gross: truck(g, gId) } : {}), ...(w != null && wId !== undefined ? { tare: truck(w, wId) } : {}) },
});
const solid = (takeId: number, plateNo: string): ScaleHistoryTakePlate => ({ takeId, state: 'SOLID', plateNo, full: true });

describe('slipTakeIds（総重量は最初・皮重は最後の大秤の取り入れ）', () => {
  it('分けた伝票: 総重量は 1 行目・皮重は最後の行', () => {
    expect(slipTakeIds([row(5620, 4000, 11, 12), row(4000, 3180, undefined, 13)])).toEqual({ gross: 11, tare: 13 });
  });
  it('手で直した格（値が印と違う）・小秤・複写は数えない', () => {
    const edited: TruckRow = { grossWeight: '5630', emptyWeight: '', scaleMarks: { gross: truck(5620, 11) } };
    const small: TruckRow = { grossWeight: '30', emptyWeight: '', scaleMarks: { gross: { kind: 'scale', source: 'small', seq: 1, value: 30, takeId: 9 } } };
    const copy: TruckRow = { grossWeight: '', emptyWeight: '400', scaleMarks: { tare: { kind: 'copy', value: 400 } } };
    expect(slipTakeIds([edited, small, copy])).toEqual({ gross: null, tare: null });
  });
  it('takeId の無い印（履歴から取った値）は数えない', () => {
    expect(slipTakeIds([row(5620, 3180, undefined, undefined)])).toEqual({ gross: null, tare: null });
  });
  it('鍵は重複なし・昇順', () => {
    expect(takeIdsKey({ gross: 13, tare: 11 })).toBe('11,13');
    expect(takeIdsKey({ gross: 5, tare: 5 })).toBe('5');
    expect(takeIdsKey({ gross: null, tare: null })).toBe('');
  });
});

describe('slipCamView', () => {
  it('取り入れが無ければ出さない', () => {
    expect(slipCamView({ gross: null, tare: null }, [])).toBeNull();
  });
  it('答えがまだ無い格は「—」', () => {
    const v = slipCamView({ gross: 11, tare: 12 }, null);
    expect(slipCamText(v!.gross, v!.swapped, 'gross')).toEqual({ key: null, text: '—', tone: 'muted' });
    expect(v!.swapped).toBeNull();
  });
  it('同じ車なら両方に番号・黄色なし', () => {
    const v = slipCamView({ gross: 11, tare: 12 }, [solid(11, '1234'), solid(12, '1234')])!;
    expect(v.swapped).toBeNull();
    expect(slipCamText(v.tare, v.swapped, 'tare')).toMatchObject({ key: 'scaleHistory.cam.plate', params: { p: '1234' }, tone: 'solid' });
  });
  it('総重量と皮重で別の車（両方 SOLID）→ 皮重の格が黄色', () => {
    const v = slipCamView({ gross: 11, tare: 12 }, [solid(11, '1234'), solid(12, '5678')])!;
    expect(v.swapped).toEqual({ gross: '1234', tare: '5678' });
    expect(slipCamText(v.tare, v.swapped, 'tare')).toMatchObject({ key: 'slip.rail.weigh.camSwapped', params: { p: '5678' }, tone: 'warn' });
    expect(slipCamText(v.tare, v.swapped, 'tare', true)).toMatchObject({ key: 'scaleHistory.cam.plate', params: { p: '5678' }, tone: 'warn' });
    expect(slipCamText(v.gross, v.swapped, 'gross')).toMatchObject({ key: 'scaleHistory.cam.plate', tone: 'solid' });
  });
  it('片方が WEAK なら別の車とは言わない', () => {
    const v = slipCamView({ gross: 11, tare: 12 }, [solid(11, '1234'), { takeId: 12, state: 'WEAK', plateNo: '5678' }])!;
    expect(v.swapped).toBeNull();
  });
  it('待読は聞き直す・確定は聞かない', () => {
    expect(takePlatePending({ takeId: 1, state: 'UNREAD' })).toBe(true);
    expect(takePlatePending({ takeId: 1, state: null })).toBe(true);
    expect(takePlatePending(undefined)).toBe(true);
    expect(takePlatePending({ takeId: 1, state: 'NONE' })).toBe(false);
    expect(takePlatePending(solid(1, '1'))).toBe(false);
  });
});

describe('usualTareHint（皮重の時だけ・3 趟以上）', () => {
  const u = { plate: '1234', samples: 6, min: 3170, max: 3210, median: 3190 };
  it('皮重へ入る時に幅を出す', () => {
    expect(usualTareHint('tare', '1234', u)).toEqual({ key: 'scale.band.usualTare', params: { min: '3,170', max: '3,210' } });
  });
  it('幅が無ければ 1 つ', () => {
    expect(usualTareHint('tare', '1234', { ...u, min: 3200, max: 3200 })).toEqual({ key: 'scale.band.usualTareOne', params: { kg: '3,200' } });
  });
  it('総重量・3 趟未満・車番が違う（打ち直した直後）は出さない', () => {
    expect(usualTareHint('gross', '1234', u)).toBeNull();
    expect(usualTareHint('tare', '1234', { ...u, samples: 2 })).toBeNull();
    expect(usualTareHint('tare', '5678', u)).toBeNull();
    expect(usualTareHint('tare', '1234', null)).toBeNull();
  });
  it('聞く車番: 0・空は聞かない、空白は落とす', () => {
    expect(usualTarePlate(' 1234 ')).toBe('1234');
    expect(usualTarePlate('0')).toBeNull();
    expect(usualTarePlate('')).toBeNull();
    expect(usualTarePlate(null)).toBeNull();
  });
});
