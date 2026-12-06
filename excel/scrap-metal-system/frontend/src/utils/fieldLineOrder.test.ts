import { describe, expect, it } from 'vitest';
import { emptySlipFormItem } from '../types';
import { tabFromSnapshot } from '../field/fieldModel';
import { decodeFieldSnapshot, type FieldSnapshot } from './fieldSharedWorkSnapshot';
import { fiveMeasurementSnapshotFixture } from './fieldSharedWorkSnapshot.fixtures';
import { enteredLineOrder, mergeFieldReadings, readingValuesOf, type FieldReadingPatch } from './fieldOrderTabs';

/**
 * 外場で打った順 ＝ 外場の画面・PC の開単タブ・伝票の行の順（2026-10-31 宣伝片の録画で発見）。
 * 行の id は端末の randomUUID なので、id の字の順に並べると毎回ばらばらになる。
 * 打った順は kernel の lines の鍵の並び（shared_work_lines.created_seq 順）で届く。
 * 配列（sourceStates・readingSources・leases）は line_id の字の順のまま：readingSources は解読器が字の順を強制し、
 * どの配列も同じ cursor で並びが変わると端末の受信器が FIELD_SNAPSHOT_FAILED で拒む（PR #1240 Codex 指摘）。
 */
const ENTERED = [
  { lineId: 'f3a1-line', readingId: 'f3a1-read', productId: '1', name: '鉄くず' },
  { lineId: '3b07-line', readingId: '3b07-read', productId: '2', name: '雑線A' },
  { lineId: 'c9d2-line', readingId: 'c9d2-read', productId: '3', name: 'ピカ銅' },
  { lineId: '0e45-line', readingId: '0e45-read', productId: '4', name: 'アルミサッシ' },
];
const nameOf = (id: string) => ENTERED.find((e) => e.productId === id)?.name ?? null;

/** 1 行の解読済み fixture を雛形に、4 行の来場を作る（lines の鍵＝打った順・配列はどれも字の順） */
function fourLines(): FieldSnapshot {
  const s = decodeFieldSnapshot(fiveMeasurementSnapshotFixture());
  const state = s.kernel.result.state;
  const lineT = state.lines['line A'];
  const readingT = lineT.readings['reading A'];
  const sourceT = s.readingSources[0];
  const stateT = s.fieldState.sourceStates[0];
  const leaseT = s.kernel.result.leases[0];
  state.lines = Object.fromEntries(ENTERED.map((e) => [e.lineId, {
    ...lineT, lineId: e.lineId, readings: { [e.readingId]: { ...readingT, recorded: readingT.recorded && { ...readingT.recorded, readingId: e.readingId } } },
  }]));
  const lexical = [...ENTERED].sort((a, b) => (a.lineId < b.lineId ? -1 : 1));
  s.fieldState.sourceStates = lexical.map((e) => ({ ...stateT, lineId: e.lineId }));
  s.kernel.result.leases = lexical.map((e) => ({ ...leaseT, lineId: e.lineId }));
  s.readingSources = lexical.map((e) => ({ ...sourceT, lineId: e.lineId, readingId: e.readingId, recordedSource: sourceT.recordedSource && { ...sourceT.recordedSource, sourceLineId: e.lineId, productId: e.productId } }));
  return s;
}

describe('外場の行は打った順（kernel の lines の鍵の並び）で出す', () => {
  it('前提: lines の鍵は打った順・配列はどれも字の順（食い違う来場で試す）', () => {
    const s = fourLines();
    const lexical = ['0e45-line', '3b07-line', 'c9d2-line', 'f3a1-line'];
    expect(Object.keys(s.kernel.result.state.lines)).toEqual(ENTERED.map((e) => e.lineId));
    expect(s.readingSources.map((r) => r.lineId)).toEqual(lexical);
    expect(s.fieldState.sourceStates.map((r) => r.lineId)).toEqual(lexical);
    expect(s.kernel.result.leases.map((r) => r.lineId)).toEqual(lexical);
  });

  it('readingValuesOf は打った順', () => {
    expect([...readingValuesOf(fourLines(), nameOf).values()].map((v) => v.productName))
      .toEqual(['鉄くず', '雑線A', 'ピカ銅', 'アルミサッシ']);
  });

  it('外場の画面（tabFromSnapshot）も打った順', () => {
    expect(tabFromSnapshot(fourLines(), nameOf, null, null).rows.map((r) => r.productName))
      .toEqual(['鉄くず', '雑線A', 'ピカ銅', 'アルミサッシ']);
  });

  it('PC の開単タブへ置く順も打った順（伝票の line_no はこの並びの添字＋1）', () => {
    const patches: FieldReadingPatch[] = [...readingValuesOf(fourLines(), nameOf)].map(([readingId, v]) => ({ readingId, ...v }));
    const blank = Array.from({ length: 7 }, emptySlipFormItem);
    const items = mergeFieldReadings(blank, patches, () => '0').items.filter((it) => it.productName !== '');
    expect(items.map((it) => it.productName)).toEqual(['鉄くず', '雑線A', 'ピカ銅', 'アルミサッシ']);
  });

  it('JSON を通しても鍵の並びは残る（鍵は UUID で整数の形にならない）', () => {
    const s = JSON.parse(JSON.stringify(fourLines())) as FieldSnapshot;
    expect([...readingValuesOf(s, nameOf).values()].map((v) => v.productName))
      .toEqual(['鉄くず', '雑線A', 'ピカ銅', 'アルミサッシ']);
  });

  it('lines に無い行（起こらないはず）は落とさず末尾へ・その中は lineId の順', () => {
    const order = enteredLineOrder(fourLines());
    expect(['zz-gone', 'aa-gone', '0e45-line', 'f3a1-line'].sort(order))
      .toEqual(['f3a1-line', '0e45-line', 'aa-gone', 'zz-gone']);
  });
});
