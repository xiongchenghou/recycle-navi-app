/**
 * 変異検査で見つかった抜け（第 4 弾・11-18）。fieldModel／fieldTabLabel／fieldColumns の境目を一つずつ固定する。
 * 既存の fieldModel.test.ts を触らない（並行の PR と衝突させない）ため別の綴りに置く。
 */
import { describe, expect, it } from 'vitest';
import { decodeFieldSnapshot } from '../utils/fieldSharedWorkSnapshot';
import { fiveMeasurementSnapshotFixture } from '../utils/fieldSharedWorkSnapshot.fixtures';
import { fieldDeductKg, fieldDustCell } from './fieldColumns';
import {
  formatKg, isGomiRow, isOfficeRow, mergeEdited, officeArrivals, plateChanged, rememberMine, rowEditable, rowNeedsProduct, rowWeights,
  sendButtonOf, sendButtonSolid, tabFromSnapshot, tabTotals, withPickedProduct, type FieldRow, type FieldTab,
} from './fieldModel';
import { sameVehicleNumbers } from './fieldTabLabel';

const row = (over: Partial<FieldRow> = {}): FieldRow => ({
  key: 'k1', readingId: null, lineId: null, productId: '7', productName: '鉄くず',
  gross: '85.2', tare: '5.2', dustRate: '5', deduction: '3.2', ...over,
});
const tab = (over: Partial<FieldTab> = {}): FieldTab => ({
  key: 't1', workId: 'w', vehicleNo: '1234', plate: { region: '', plateClass: '', kana: '' }, rows: [row()], remark: '',
  status: 'input', dirtySinceSend: false, officeBusyRowKeys: [], officeChangedCells: [], ...over,
});
const snap = () => decodeFieldSnapshot(fiveMeasurementSnapshotFixture());
const name = () => '鉄くず';

describe('行の種類', () => {
  it('品名未入力（""）の行はゴミではない', () => {
    expect(isGomiRow({ productId: '' })).toBe(false);
  });
  it('内場の行は読取 ID が pc- で始まるものだけ（途中に pc- があっても外場の行）', () => {
    expect(isOfficeRow({ readingId: 'pc-1' })).toBe(true);
    expect(isOfficeRow({ readingId: 'x-pc-1' })).toBe(false);
  });
});

describe('重量の境目', () => {
  it('総重量 0・負は計算しない', () => {
    expect(rowWeights(row({ gross: '0' }))).toBeNull();
    expect(rowWeights(row({ gross: '-5' }))).toBeNull();
  });
  it('ダスト率は 0〜100% に収める', () => {
    expect(rowWeights(row({ gross: '100', tare: '0', dustRate: '150', deduction: '0' }))!.dustKg).toBe(100);
    expect(rowWeights(row({ gross: '100', tare: '0', dustRate: '-10', deduction: '0' }))!.dustKg).toBe(0);
  });
  it('皮重だけ打った行も品名待ち', () => {
    expect(rowNeedsProduct(row({ productId: null, gross: '', tare: '30', dustRate: '', deduction: '' }))).toBe(true);
  });
  it('合計の正味は小数 2 桁へ丸める（足し算の誤差を出さない）', () => {
    const r = (key: string, gross: string) => row({ key, gross, tare: '0', dustRate: '0', deduction: '0' });
    expect(tabTotals({ rows: [r('a', '0.1'), r('b', '0.2')] }).net).toBe(0.3);
  });
  it('整数の重量も小数 1 桁で見せる', () => {
    expect(formatKg(120)).toBe('120.0');
  });
});

describe('品名を選ぶ', () => {
  it('同じ品目を選び直してもダスト・重量引は打った値のまま', () => {
    const p = { id: 'p1', name: 'アルミ缶', defaultDustRate: '5', defaultDeduction: '2' };
    expect(withPickedProduct(row({ productId: 'p1', dustRate: '3', deduction: '1' }), p)).toMatchObject({ dustRate: '3', deduction: '1' });
  });
  it('別の品目へ替えて既定の重量引が無ければ、打った重量引を残す', () => {
    const p = { id: 'p1', name: 'アルミ缶', defaultDustRate: '5', defaultDeduction: null };
    expect(withPickedProduct(row({ productId: 'p2', deduction: '20' }), p).deduction).toBe('20');
  });
});

describe('送信の釦と編集', () => {
  it('新しい（まだ後端に無い）来場は送れない・直せない', () => {
    expect(sendButtonOf(tab({ status: 'new' }), true)).toEqual({ kind: 'send', enabled: false });
    expect(rowEditable(tab({ status: 'new' }), null)).toBe(false);
  });
  it('オフラインの「結果を確認」は欠けがあっても実心', () => {
    expect(sendButtonSolid(tab({ rows: [row({ gross: '' })] }), { kind: 'check', enabled: true })).toBe(true);
  });
  it('内場からの来場が同時に 2 台見えたら、最初の 1 台を返す', () => {
    const seen = { current: new Set<string>() };
    const hit = officeArrivals(seen, [{ workId: 'a', fromOffice: true, vehicleNo: '1' }, { workId: 'b', fromOffice: true, vehicleNo: '2' }]);
    expect(hit?.workId).toBe('a');
  });
});

describe('自分が書いた格の覚え', () => {
  it('読取 ID の無い行は覚えない', () => {
    const mine = new Map<string, string>();
    rememberMine(mine, null, row({ readingId: null }));
    expect(mine.size).toBe(0);
  });
  it('新しい行は打った格だけ覚える（空の格は覚えない）', () => {
    const mine = new Map<string, string>();
    rememberMine(mine, null, row({ readingId: 'r1', productId: null, gross: '80', tare: '', dustRate: '', deduction: '' }));
    expect([...mine.keys()]).toEqual(['r1:gross']);
  });
});

describe('スナップショット → タブ（境目）', () => {
  it('消した読取は行にしない', () => {
    const s = snap();
    s.kernel.result.state.deletedReadingIds = ['reading A'];
    expect(tabFromSnapshot(s, name, null, null).rows).toEqual([]);
  });
  it('lifecycle が final なら採用済み', () => {
    const s = snap();
    s.kernel.result.state.lifecycle = 'final';
    expect(tabFromSnapshot(s, name, null, null).status).toBe('lock');
  });
  it('自分の借り・離した借りは内場の入力中に数えない', () => {
    const s = snap();
    s.kernel.result.leases = [{ lineId: 'line A', held: true, holderRef: 'me', expiresAtMs: 1 }];
    expect(tabFromSnapshot(s, name, null, 'me').officeBusyRowKeys).toEqual([]);
    s.kernel.result.leases = [{ lineId: 'line A', held: false, holderRef: 'office-pc', expiresAtMs: 1 }];
    expect(tabFromSnapshot(s, name, null, 'me').officeBusyRowKeys).toEqual([]);
  });
  it('前回内場が入力中だった行は、借りが外れた後の差分も光らせる・品目／皮重／ダスト／重量引も印す', () => {
    const s = snap();
    const before = tabFromSnapshot(s, name, null, 'me');
    const k = before.rows[0].key;
    const prev: FieldTab = {
      ...before, officeBusyRowKeys: [k],
      rows: before.rows.map((r) => ({ ...r, productId: 'other', tare: '9', dustRate: '9', deduction: '9' })),
    };
    expect(tabFromSnapshot(s, name, prev, 'me').officeChangedCells).toEqual([`${k}:product`, `${k}:tare`, `${k}:dust`, `${k}:deduction`]);
  });
  it('前のタブのキー・備考を引き継ぐ', () => {
    const s = snap();
    const prev = { ...tabFromSnapshot(s, name, null, null), key: 'local-1', remark: 'メモ' };
    expect(tabFromSnapshot(s, name, prev, null)).toMatchObject({ key: 'local-1', remark: 'メモ' });
  });
  it('送信済みのまま直した印は残す・入力中からの送信では直した印を持ち込まない', () => {
    const s = snap();
    s.fieldState.fieldPart.status = 'complete';
    const base = tabFromSnapshot(s, name, null, null);
    expect(tabFromSnapshot(s, name, { ...base, status: 'sent', dirtySinceSend: true }, null).dirtySinceSend).toBe(true);
    expect(tabFromSnapshot(s, name, { ...base, status: 'input', dirtySinceSend: true }, null).dirtySinceSend).toBe(false);
  });
  it('作成順は呼出番号を 6 桁へ 0 埋め（字の順で比べられる）', () => {
    expect(tabFromSnapshot(snap(), name, null, null).createdOrder).toBe('2026-10-03#000001');
  });
});

describe('mergeEdited・plateChanged', () => {
  it('皮重を変えたら外場の値', () => {
    const base: FieldRow = { key: 'a', readingId: 'a', lineId: 'L', productId: '1', productName: '込銅', gross: '120', tare: '0', dustRate: '0', deduction: '0' };
    expect(mergeEdited(base, base, { ...base, tare: '7' }).tare).toBe('7');
  });
  it('車番・地名・かなのどれが違っても「変わった」', () => {
    const s = snap(); // plate: number '0'・他は null
    const t = { vehicleNo: '0', plate: { region: '', plateClass: '', kana: '' } };
    expect(plateChanged(t, s)).toBe(false);
    expect(plateChanged({ ...t, vehicleNo: '1' }, s)).toBe(true);
    expect(plateChanged({ ...t, plate: { ...t.plate, region: '品川' } }, s)).toBe(true);
    expect(plateChanged({ ...t, plate: { ...t.plate, kana: 'あ' } }, s)).toBe(true);
  });
});

describe('同じ車号の ①②（fieldTabLabel）', () => {
  const t = (key: string, region: string, plateClass: string) => ({ key, workId: key, vehicleNo: '12', plate: { region, plateClass, kana: 'あ' }, createdOrder: null });
  it('地名が違えば別の車（番号を振らない）', () => {
    expect(sameVehicleNumbers([t('a', '品川', '300'), t('b', '練馬', '300')]).size).toBe(0);
  });
  it('分類番号が違えば別の車', () => {
    expect(sameVehicleNumbers([t('a', '品川', '300'), t('b', '品川', '500')]).size).toBe(0);
  });
});

describe('ダスト・引くの格（fieldColumns）', () => {
  it('率が無くても kg で引いていれば出す', () => {
    expect(fieldDustCell({ dustRate: '' }, 3, null)).not.toBeNull();
  });
  it('負のダストは引く合計に足さない', () => {
    expect(fieldDeductKg({ tare: '10', deduction: '0' }, -5)).toBe(10);
  });
  it('数でない欄は 0 として数える', () => {
    expect(fieldDeductKg({ tare: 'abc', deduction: '2' }, 0)).toBe(2);
  });
});
