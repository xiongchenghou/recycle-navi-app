import { describe, expect, it } from 'vitest';
import type { Customer, PlateHistoryCar } from '../types';
import { candidatePlateView, carDateLabel, carPanelPlacement, filterCars, isCurrentCar } from './plateHistory';

const car = (plateNo: string, over: Partial<PlateHistoryCar> = {}): PlateHistoryCar => ({
  plateNo, plateRegion: '', plateClass: '', plateKana: '', lastUsedAt: '2026-11-02', useCount: 1, ...over,
});
const customer = (over: Partial<Customer>) => ({ id: 1, name: '合成客', plateNo: '4298', region: '', features: '', ...over }) as Customer;

describe('candidatePlateView 候補の車牌の席', () => {
  it('調べていない経路は今までの車牌', () => {
    expect(candidatePlateView(customer({}), '').mode).toBe('card');
  });
  it('車号で探した行は車を並べない（裁定 191・出すのは探した車号だけ）', () => {
    const c = customer({ slipPlateNo: '2026', plateHistory: [car('2026'), car('4298')], plateHistoryTotal: 2 });
    expect(candidatePlateView(c, '2026').mode).toBe('card');
  });
  it('档案の 1 台だけなら今までの車牌', () => {
    expect(candidatePlateView(customer({ plateHistory: [car('4298', { registered: true })], plateHistoryTotal: 1 }), '').mode).toBe('card');
  });
  it('伝票の 1 台だけ（档案と違う）は並べる', () => {
    expect(candidatePlateView(customer({ plateNo: '', plateHistory: [car('2026')], plateHistoryTotal: 1 }), '').mode).toBe('list');
  });
  it('車の記録が無く档案も空なら「記録なし」・档案に 0 号があれば今までの車牌', () => {
    expect(candidatePlateView(customer({ plateNo: '', plateHistory: [], plateHistoryTotal: 0 }), '').mode).toBe('none');
    expect(candidatePlateView(customer({ plateNo: '0', plateHistory: [], plateHistoryTotal: 0 }), '').mode).toBe('card');
  });
  it('3 台までは全部・4 台からは 2 台＋全部 N 台（行の高さを変えない）', () => {
    const three = candidatePlateView(customer({ plateHistory: [car('1'), car('2'), car('3')], plateHistoryTotal: 3 }), '');
    expect(three).toMatchObject({ mode: 'list', more: false, total: 3 });
    if (three.mode === 'list') expect(three.shown).toHaveLength(3);
    const four = candidatePlateView(customer({ plateHistory: [car('1'), car('2'), car('3'), car('4')], plateHistoryTotal: 4 }), '');
    expect(four).toMatchObject({ mode: 'list', more: true, total: 4 });
    if (four.mode === 'list') expect(four.shown.map(c => c.plateNo)).toEqual(['1', '2']);
  });
  it('いま打ってある車号の車を先頭へ（0 埋めでも同じ車）・隠れていても前に出す', () => {
    const view = candidatePlateView(customer({ plateHistory: [car('1'), car('2'), car('3'), car('38')], plateHistoryTotal: 4 }), '0038');
    if (view.mode !== 'list') throw new Error('list のはず');
    expect(view.shown.map(c => c.plateNo)).toEqual(['38', '1']);
  });
  it('総数は後端の値（50 台で切っても本当の台数を言う）', () => {
    const view = candidatePlateView(customer({ plateHistory: [car('1'), car('2'), car('3'), car('4')], plateHistoryTotal: 60 }), '');
    expect(view).toMatchObject({ total: 60 });
  });
});

it('isCurrentCar: 空の車号はどの車でもない', () => {
  expect(isCurrentCar(car('38'), '')).toBe(false);
  expect(isCurrentCar(car('38'), '0000')).toBe(false);
  expect(isCurrentCar(car('38'), '３８')).toBe(true);
});

it('filterCars: 全角でも探せる・空なら全部', () => {
  const cars = [car('2026'), car('4298')];
  expect(filterCars(cars, '２０').map(c => c.plateNo)).toEqual(['2026']);
  expect(filterCars(cars, '')).toHaveLength(2);
});

it('carDateLabel: 月/日・無ければ空', () => {
  expect(carDateLabel('2026-11-02')).toBe('11/02');
  expect(carDateLabel(null)).toBe('');
});

describe('carPanelPlacement 窓は画面から出ない', () => {
  it('下に入れば下・右端は押し戻す', () => {
    const at = carPanelPlacement({ left: 1100, top: 100, bottom: 124 }, 1280, 720);
    expect(at).toMatchObject({ left: 1280 - 468 - 8, width: 468, top: 128 });
  });
  it('下が狭くて上が広ければ上', () => {
    const at = carPanelPlacement({ left: 100, top: 600, bottom: 624 }, 1280, 720);
    expect(at).toMatchObject({ bottom: 720 - 600 + 4, maxHeight: 588 });
  });
  it('狭い画面は幅を縮める', () => {
    expect(carPanelPlacement({ left: 20, top: 100, bottom: 124 }, 375, 812)).toMatchObject({ left: 8, width: 359 });
  });
});
