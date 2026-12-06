import { describe, expect, it } from 'vitest';
import type { Customer, PlateHistoryCar } from '../types';
import {
  isValidNewCarPlate, newCarNote, newCarPrimaryKey, otherDriverFrom, ownCarOf, ownCarWithPickedDetails,
  prefilledNewCarPlate, rowCurrentCar, sanitizeNewCarPlate, type NewCarRowFacts,
} from './candidateNewCar';
import { carPanelPlacement } from './plateHistory';
import { manualPlateEditForNewCar, manualPlateNotice } from './currentVisitVehicle';

const customer = (over: Partial<Customer> = {}) => ({ id: 1, name: '見本 太郎', plateNo: '333', plateRegion: '品川', plateClass: '300', plateKana: 'あ', ...over }) as Customer;
const car = (plateNo: string, over: Partial<PlateHistoryCar> = {}): PlateHistoryCar =>
  ({ plateNo, plateRegion: '', plateClass: '', plateKana: '', lastUsedAt: '2026-10-28', useCount: 1, ...over });
const row = (over: Partial<NewCarRowFacts> = {}): NewCarRowFacts => ({ actionKey: 'selectConfirm', corporate: false, salesMode: false, ...over });

describe('車号の欄', () => {
  it('全角は半角へ・数字以外は落とす・4 桁まで', () => {
    expect(sanitizeNewCarPlate('４４４')).toBe('444');
    expect(sanitizeNewCarPlate('4a4-4')).toBe('444');
    expect(sanitizeNewCarPlate('123456')).toBe('1234');
  });
  it('0 は新しい車にしない（1〜9999）', () => {
    expect(isValidNewCarPlate('')).toBe(false);
    expect(isValidNewCarPlate('0')).toBe(false);
    expect(isValidNewCarPlate('000')).toBe(false);
    expect(isValidNewCarPlate('1')).toBe(true);
    expect(isValidNewCarPlate('9999')).toBe(true);
  });
});

describe('この行の今の車', () => {
  it('探した車号 → 档案 → 最新の履歴 の順', () => {
    expect(rowCurrentCar(customer({ slipPlateNo: '555', slipPlateRegion: '足立' }))).toMatchObject({ plateNo: '555', plateRegion: '足立', registered: false });
    expect(rowCurrentCar(customer())).toMatchObject({ plateNo: '333', plateRegion: '品川', registered: true });
    expect(rowCurrentCar(customer({ plateNo: '', plateHistory: [car('777', { plateRegion: '練馬' }), car('888')] }))).toMatchObject({ plateNo: '777', plateRegion: '練馬' });
  });
  it('0 号と車の記録なしは「元の車」が無い', () => {
    expect(rowCurrentCar(customer({ plateNo: '0', plateHistory: [] }))).toBeNull();
    expect(rowCurrentCar(customer({ plateNo: '', plateHistory: [] }))).toBeNull();
  });
});

describe('打った番号が既知の車か', () => {
  it('档案・履歴・探した車号はどれも既知（0038＝38）', () => {
    expect(ownCarOf(customer(), '0333')).toMatchObject({ plateNo: '333', registered: true });
    expect(ownCarOf(customer({ plateHistory: [car('444', { plateRegion: '足立' })] }), '444')).toMatchObject({ plateRegion: '足立', registered: false });
    expect(ownCarOf(customer({ slipPlateNo: '555', slipPlateClass: '100' }), '555')).toMatchObject({ plateClass: '100', registered: false });
  });
  it('知らない番号・空は null', () => {
    expect(ownCarOf(customer(), '444')).toBeNull();
    expect(ownCarOf(customer(), '')).toBeNull();
  });
  it('窓で詳細を選んでいれば先に立て、档案の車でも档案へ書かせない（裁定 204）', () => {
    const own = ownCarOf(customer(), '333')!;
    expect(ownCarWithPickedDetails(own, { plateRegion: '', plateClass: '', plateKana: '' })).toEqual(own);
    expect(ownCarWithPickedDetails(own, { plateRegion: '足立', plateClass: '', plateKana: '' }))
      .toMatchObject({ plateRegion: '足立', plateClass: '300', plateKana: 'あ', registered: false });
  });
});

describe('車号欄の番号を持ち込むか', () => {
  it('知らない番号だけ持ち込む', () => {
    expect(prefilledNewCarPlate(customer(), '444')).toBe('444');
    expect(prefilledNewCarPlate(customer(), '４４４')).toBe('444');
    expect(prefilledNewCarPlate(customer(), '0444')).toBe('444');
  });
  it('この行の車・0・空・数字以外・5 桁以上は持ち込まない', () => {
    for (const typed of ['333', '0', '000', '', undefined, '山田', '12345']) expect(prefilledNewCarPlate(customer(), typed)).toBe('');
  });
});

describe('主釦の言葉', () => {
  it('新しい車は「登録して〜」、既知の車は行の釦と同じ', () => {
    expect(newCarPrimaryKey(false, 'selectConfirm')).toBe('ui.customerSearch.newCar.primary.selectConfirm');
    expect(newCarPrimaryKey(false, 'selectScan')).toBe('ui.customerSearch.newCar.primary.selectScan');
    expect(newCarPrimaryKey(false, 'select')).toBe('ui.customerSearch.newCar.primary.select');
    expect(newCarPrimaryKey(true, 'selectConfirm')).toBe('ui.customerSearch.candidate.selectConfirm');
  });
});

describe('予約した 1 行', () => {
  const base = { plate: '444', isOwnCar: false, otherDriver: null, prefilled: '', row: row() };
  it('優先順: 空 > 既知 > 他の客 > 持ち込み > 読み取り > 販売 > 法人', () => {
    const other = { name: '別人', date: '10/28' };
    const all = { row: row({ actionKey: 'selectScan', corporate: true, salesMode: true }), prefilled: '444', otherDriver: other };
    expect(newCarNote({ ...all, plate: '', isOwnCar: true })?.key).toBe('empty');
    expect(newCarNote({ ...all, plate: '0', isOwnCar: false })?.key).toBe('empty');
    expect(newCarNote({ ...all, plate: '444', isOwnCar: true, isCurrentCar: true })?.key).toBe('same');
    expect(newCarNote({ ...all, plate: '444', isOwnCar: true })?.key).toBe('ownOther');
    expect(newCarNote({ ...all, plate: '444', isOwnCar: false })).toMatchObject({ key: 'other', name: '別人', date: '10/28', tone: 'warn' });
    expect(newCarNote({ ...all, plate: '444', isOwnCar: false, otherDriver: null })?.key).toBe('prefilled');
    expect(newCarNote({ ...all, plate: '555', isOwnCar: false, otherDriver: null })?.key).toBe('scan');
    expect(newCarNote({ ...base, row: row({ actionKey: 'select', corporate: true, salesMode: true }) })?.key).toBe('sale');
    expect(newCarNote({ ...base, row: row({ actionKey: 'select', corporate: true }) })?.key).toBe('corp');
  });
  it('持ち込みの番号を打ち替えたら持ち込みの提示は消える', () => {
    expect(newCarNote({ ...base, plate: '555', prefilled: '444' })).toBeNull();
  });
  it('確認できる普通の客は何も出さない', () => {
    expect(newCarNote(base)).toBeNull();
  });
});

describe('別の客の記録', () => {
  const label = (at: string | null | undefined) => (at ? '10/28' : '');
  it('自分は除く', () => {
    expect(otherDriverFrom([customer(), customer({ id: 2, name: '別人', slipPlateLastUsedAt: '2026-10-28' })], 1, label)).toEqual({ name: '別人', date: '10/28' });
    expect(otherDriverFrom([customer()], 1, label)).toBeNull();
    expect(otherDriverFrom([], 1, label)).toBeNull();
  });
});

describe('窓の置き場', () => {
  const button = (top: number) => ({ left: 100, top, bottom: top + 24 });
  it('520px が下に入れば下', () => {
    expect(carPanelPlacement(button(300), 1920, 945, 520)).toMatchObject({ top: 328 });
  });
  it('入らず上の方が広ければ上', () => {
    expect(carPanelPlacement(button(600), 1920, 945, 520)).toMatchObject({ bottom: 349 });
  });
  it('「全部」の窓の既定は 240 のまま', () => {
    expect(carPanelPlacement(button(600), 1920, 945)).toMatchObject({ top: 628 });
  });
});

describe('橙の一行の印', () => {
  it('元の車を控え、一行は 元→新', () => {
    const mark = manualPlateEditForNewCar(1, { plateNo: '333', plateRegion: '品川', plateClass: '300', plateKana: 'あ' });
    expect(mark).toEqual({ customerId: 1, plateNo: '333', region: '品川', plateClass: '300', kana: 'あ' });
    expect(manualPlateNotice({ customerId: 1, plateNo: '444', manualPlateEdit: mark })).toEqual({ from: '333', to: '444' });
  });
  it('元の車が無ければ印も一行も無い', () => {
    expect(manualPlateEditForNewCar(1, null)).toBeUndefined();
    expect(manualPlateEditForNewCar(1, { plateNo: '0' })).toBeUndefined();
  });
});
