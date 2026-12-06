import { describe, it, expect } from 'vitest';
import { emptySlipFormItem } from '../types';
import { decimalForRow, fieldForcedSeenOf, fieldRowKey, fieldSeenCursorOf, mergeFieldReadings, readingValuesOf, sameDecimal, shouldOpenTabFor } from './fieldOrderTabs';
import { fieldPrevOf, notePcAccepted, pcAcceptedReading, resetPcAccepted } from './fieldPcEdit';

const dust = (id: string) => (id === '7' ? '5' : '');
const blank = () => [emptySlipFormItem(), emptySlipFormItem(), emptySlipFormItem()];
const v = (over = {}) => ({ productId: '7', productName: '鉄くず', gross: '12.5', deduction: '0.5', ...over });

describe('decimalForRow', () => {
  it('末尾の 0 を落とし、不正は空', () => {
    expect(decimalForRow('12.50')).toBe('12.5');
    expect(decimalForRow('7.000')).toBe('7');
    expect(decimalForRow('7')).toBe('7');
    expect(decimalForRow('abc')).toBe('');
    expect(decimalForRow(undefined)).toBe('');
  });
});

describe('mergeFieldReadings', () => {
  it('初回は最初の空行へ品目と重量だけを置く（単価・金額・税は触らない）', () => {
    const r = mergeFieldReadings(blank(), [{ readingId: 'r1', ...v() }], dust);
    expect(r.changed).toBe(true);
    const row = r.items[0];
    expect(row).toMatchObject({ productName: '鉄くず', grossWeight: '12.5', weightDeduction: '0.5', emptyWeight: '0', dustRate: '0', clientItemKey: fieldRowKey('r1') });
    expect(row.unitPrice).toBe('');
    expect(row.amount).toBe('');
    expect(r.items.slice(1).every((it) => it.productName === '')).toBe(true);
  });

  it('空行が無ければ末尾へ足す', () => {
    const full = blank().map((it, i) => ({ ...it, productName: `x${i}`, grossWeight: '1' }));
    const r = mergeFieldReadings(full, [{ readingId: 'r1', ...v() }], dust);
    expect(r.items).toHaveLength(4);
    expect(r.items[3].productName).toBe('鉄くず');
  });

  it('再送は同じ行を更新し、行を増やさない', () => {
    const first = mergeFieldReadings(blank(), [{ readingId: 'r1', ...v() }], dust).items;
    const r = mergeFieldReadings(first, [{ readingId: 'r1', ...v({ gross: '20' }), prev: v() }], dust);
    expect(r.items).toHaveLength(3);
    expect(r.items.filter((it) => it.clientItemKey === fieldRowKey('r1'))).toHaveLength(1);
    expect(r.items[0].grossWeight).toBe('20');
    expect(r.conflicts).toBe(0);
  });

  it('🔴 操作員が手直しした欄は上書きしない（衝突として数える）。手を入れていない欄は更新する', () => {
    const first = mergeFieldReadings(blank(), [{ readingId: 'r1', ...v() }], dust).items;
    first[0] = { ...first[0], grossWeight: '99' }; // 操作員が総重量を直した
    const r = mergeFieldReadings(first, [{ readingId: 'r1', ...v({ gross: '20', deduction: '1' }), prev: v() }], dust);
    expect(r.items[0].grossWeight).toBe('99');
    expect(r.items[0].weightDeduction).toBe('1');
    expect(r.conflicts).toBe(1);
    // 光らせるのは外場の値で実際に書き換えた欄だけ（手直しして守った総重量は光らせない）
    expect(r.changedCells).toEqual({ [fieldRowKey('r1')]: ['weightDeduction'] });
  });

  it('外場から新しく来た行は、外場が書く欄を全部「変更」として返す。何も変えなければ空', () => {
    const r = mergeFieldReadings(blank(), [{ readingId: 'r1', ...v() }], dust);
    expect(r.changedCells[fieldRowKey('r1')]).toEqual(['productName', 'grossWeight', 'emptyWeight', 'dustRate', 'weightDeduction']);
    expect(mergeFieldReadings(r.items, [{ readingId: 'r1', ...v(), prev: v() }], dust).changedCells).toEqual({});
  });

  it('🔴 操作員が行を消したら、外場の再送でも蘇らせない', () => {
    const first = mergeFieldReadings(blank(), [{ readingId: 'r1', ...v() }], dust).items;
    const cleared = first.map((it) => (it.clientItemKey ? emptySlipFormItem() : it));
    const r = mergeFieldReadings(cleared, [{ readingId: 'r1', ...v({ gross: '20' }), prev: v() }], dust);
    expect(r.changed).toBe(false);
    expect(r.items.every((it) => it.productName === '')).toBe(true);
  });

  it('品名が引けない読取は品名を空のまま重量だけ置く（ID を品名欄へ入れない）', () => {
    const r = mergeFieldReadings(blank(), [{ readingId: 'r1', ...v({ productName: '' }) }], dust);
    expect(r.items[0].productName).toBe('');
    expect(r.items[0].productId).toBeUndefined();
    expect(r.items[0].grossWeight).toBe('12.5');
  });
});

describe('同時編集: 同じ格は後に直した方が勝つ（大王 11-08 卡答「同一格后改的赢，被覆盖方该格闪黄」）', () => {
  const w = (gross: string) => ({ productId: '1', productName: '鉄くず', gross, deduction: '0', tare: '0', dustRate: '0' });
  const placed = () => mergeFieldReadings([emptySlipFormItem()], [{ readingId: 'r1', ...w('100') }], () => '0').items;

  it('sameDecimal: 数として同じなら同じ（"150.0" と "150"）・空は空とだけ同じ・数でない字は別', () => {
    expect(sameDecimal('150.0', '150')).toBe(true);
    expect(sameDecimal('5.00', '5')).toBe(true);
    expect(sameDecimal('', '')).toBe(true);
    expect(sameDecimal(undefined, '')).toBe(true);
    expect(sameDecimal('', '0')).toBe(false);
    expect(sameDecimal('150', '151')).toBe(false);
    expect(sameDecimal('abc', '150')).toBe(false);
    // 数でない字は前後の空白だけ違っても別（Infinity を数に数えない・変異 O2）
    expect(sameDecimal('Infinity ', 'Infinity')).toBe(false);
  });

  it('🔴 重量引の格も数として比べる: PC「2.0」・外場 1 → 2 は食い違いに数えず、格も替えない（変異 O7）', () => {
    const pc = [{ ...placed()[0], weightDeduction: '2.0' }];
    const b = mergeFieldReadings(pc, [{ readingId: 'r1', ...w('100'), deduction: '2', prev: { ...w('100'), deduction: '1' } }], () => '0');
    expect(b.items[0].weightDeduction).toBe('2.0');
    expect(b.conflicts).toBe(0);
    expect(b.changedCells[fieldRowKey('r1')] ?? []).not.toContain('weightDeduction');
  });

  it('🔴 PC が「150.0」と打って外場が 150 を受け付けた後、外場が 200 に直したら PC の格も 200 になり光る（文字の違いで「手直し」と数えない）', () => {
    const pc = [{ ...placed()[0], grossWeight: '150.0' }];
    // 外場は PC の直しを受け付けた（既読 100 → 150）。PC の格は 150.0 のまま
    const a = mergeFieldReadings(pc, [{ readingId: 'r1', ...w('150'), prev: w('100') }], () => '0');
    expect(a.items[0].grossWeight).toBe('150.0');
    // 外場が後から 200 に直した
    const b = mergeFieldReadings(a.items, [{ readingId: 'r1', ...w('200'), prev: w('150') }], () => '0');
    expect(b.items[0].grossWeight).toBe('200');
    expect(b.conflicts).toBe(0);
    expect(b.changedCells[fieldRowKey('r1')]).toContain('grossWeight');
  });

  it('🔴 皮重・ダスト率の格も数として比べる: PC が「5.0」「3.00」と打ち外場が 5・3 を受け付けた後、外場が直したら PC の格も替わり光る', () => {
    const pc = [{ ...placed()[0], emptyWeight: '5.0', dustRate: '3.00' }];
    const was = { ...w('100'), tare: '5', dustRate: '3' };
    const b = mergeFieldReadings(pc, [{ readingId: 'r1', ...w('100'), tare: '8', dustRate: '4', prev: was }], () => '0');
    expect(b.items[0].emptyWeight).toBe('8');
    expect(b.items[0].dustRate).toBe('4');
    expect(b.conflicts).toBe(0);
    expect(b.changedCells[fieldRowKey('r1')]).toEqual(expect.arrayContaining(['emptyWeight', 'dustRate']));
    // 陰性対照: 本当に手を入れた（6.0・2）格は守る
    const kept = mergeFieldReadings([{ ...placed()[0], emptyWeight: '6.0', dustRate: '2' }], [{ readingId: 'r1', ...w('100'), tare: '8', dustRate: '4', prev: was }], () => '0');
    expect(kept.items[0]).toMatchObject({ emptyWeight: '6.0', dustRate: '2' });
    expect(kept.conflicts).toBe(1);
  });

  it('🔴 皮重・率の今の格が外場の新しい値と数として同じなら何もしない（PC「5.0」・外場 4 → 5 は食い違いに数えない）', () => {
    const pc = [{ ...placed()[0], emptyWeight: '5.0', dustRate: '3.00' }];
    const b = mergeFieldReadings(pc, [{ readingId: 'r1', ...w('100'), tare: '5', dustRate: '3', prev: { ...w('100'), tare: '4', dustRate: '2' } }], () => '0');
    expect(b.items[0]).toMatchObject({ emptyWeight: '5.0', dustRate: '3.00' });
    expect(b.conflicts).toBe(0);
    expect(b.changedCells[fieldRowKey('r1')] ?? []).not.toEqual(expect.arrayContaining(['emptyWeight']));
  });

  it('🔴 PC の直しを読む前に外場がまた直しても、受け付けた値を前回値にして外場の値が入る（いつまでも取り残されない）', () => {
    resetPcAccepted();
    const pc = [{ ...placed()[0], grossWeight: '150' }];
    // PC の書き戻しを外場が受け付けた（行の版 4）。既読はまだ PC が直す前の 100
    notePcAccepted('w1', 'r1', 1, 4, { itemId: '1', weight: '150', deductionWeight: '0', tareWeight: '0', dustRate: '0' });
    const base = fieldPrevOf(w('100'), pcAcceptedReading('w1', 'r1'), { epoch: 1, lineVersion: 5 }, () => '鉄くず');
    expect(base.acc).toBe('used');
    const b = mergeFieldReadings(pc, [{ readingId: 'r1', ...w('200'), prev: base.prev }], () => '0');
    expect(b.items[0].grossWeight).toBe('200');
    expect(b.conflicts).toBe(0);
    expect(b.changedCells[fieldRowKey('r1')]).toContain('grossWeight');
    // 記録が無い（今まで）だと既読 100 と比べて「手直し」扱い＝取り残される —— この差がこの修正
    const old = mergeFieldReadings(pc, [{ readingId: 'r1', ...w('200'), prev: w('100') }], () => '0');
    expect(old.items[0].grossWeight).toBe('150');
  });

  it('PC が実際に手直しした格はこれまで通り守る（受け付け後に PC がまた直した）', () => {
    resetPcAccepted();
    notePcAccepted('w1', 'r1', 1, 4, { itemId: '1', weight: '150', deductionWeight: '0', tareWeight: '0', dustRate: '0' });
    const base = fieldPrevOf(w('100'), pcAcceptedReading('w1', 'r1'), { epoch: 1, lineVersion: 5 }, () => '鉄くず');
    const pc = [{ ...placed()[0], grossWeight: '170' }];
    const b = mergeFieldReadings(pc, [{ readingId: 'r1', ...w('200'), prev: base.prev }], () => '0');
    expect(b.items[0].grossWeight).toBe('170');
    expect(b.conflicts).toBe(1);
  });
});

describe('readingValuesOf / shouldOpenTabFor', () => {
  const snap = {
    readingSources: [
      { readingId: 'a', sourceStatus: 'AUTHORITATIVE', recordedSource: { productId: '7', grossDecimal: '10.00', deductionDecimal: '0' } },
      { readingId: 'b', sourceStatus: 'UNRECORDED', recordedSource: null },
      { readingId: 'c', sourceStatus: 'UNAVAILABLE', recordedSource: null },
    ],
  } as never;
  it('確定（AUTHORITATIVE）した読取だけを拾う。重量は十進文字列から', () => {
    const m = readingValuesOf(snap, (id) => (id === '7' ? '鉄くず' : null));
    expect([...m.keys()]).toEqual(['a']);
    expect(m.get('a')).toEqual({ productId: '7', productName: '鉄くず', gross: '10', deduction: '0', tare: '0', dustRate: '0' });
  });
  it('品名未入力（裁定 141）: productId null は品名も ID も空の行・品名の引き当てを呼ばない', () => {
    const unassigned = { readingSources: [{ readingId: 'z', sourceStatus: 'AUTHORITATIVE', recordedSource: { productId: null, grossDecimal: '120.50', deductionDecimal: '0' } }] } as never;
    const m = readingValuesOf(unassigned, () => { throw new Error('品名を引かない'); });
    expect(m.get('z')).toEqual({ productId: '', productName: '', gross: '120.5', deduction: '0', tare: '0', dustRate: '0' });
  });
  it('今日の未確定の来場だけ開く', () => {
    const w = (o = {}) => ({ callDate: '2026-10-07', lifecycle: 'open', ...o }) as never;
    expect(shouldOpenTabFor(w(), '2026-10-07')).toBe(true);
    expect(shouldOpenTabFor(w({ callDate: '2026-10-06' }), '2026-10-07')).toBe(false);
    expect(shouldOpenTabFor(w({ lifecycle: 'final' }), '2026-10-07')).toBe(false);
  });
});

describe('fieldSeenCursorOf（強制印刷の mark-printed に添える位置・V164）', () => {
  const w = (epoch: number, seq: number) => ({ epoch, seq, readings: {}, at: 1 });
  it('取り込んだ位置を返す', () => {
    expect(fieldSeenCursorOf('a', { a: w(2, 17) })).toEqual({ epoch: 2, seq: 17 });
  });
  it('まだ何も取り込んでいない（-1）・無い・壊れた値は null（外場は全部数える側）', () => {
    expect(fieldSeenCursorOf('a', { a: w(-1, -1) })).toBeNull();
    expect(fieldSeenCursorOf('a', {})).toBeNull();
    expect(fieldSeenCursorOf('a', { a: w(1.5, 3) })).toBeNull();
    expect(fieldSeenCursorOf('a', { a: { readings: {}, at: 1 } as never })).toBeNull();
  });
});

describe('fieldForcedSeenOf（戻したまま強制印刷の位置・Codex P1 #980）', () => {
  const w = (epoch: number, seq: number) => ({ epoch, seq, readings: {}, at: 1 });
  it('外場の値を当てなかった欄が無ければ取り込んだ位置', () => {
    expect(fieldForcedSeenOf({ workId: 'a' }, { a: w(2, 17) })).toEqual({ epoch: 2, seq: 17 });
    expect(fieldForcedSeenOf({ workId: 'a', conflicts: 0 }, { a: w(2, 17) })).toEqual({ epoch: 2, seq: 17 });
  });
  it('🔴 操作員が手を入れていて外場の値を当てなかった欄があれば null —— 位置は進んでいても、その直しは伝票に入っていない', () => {
    expect(fieldForcedSeenOf({ workId: 'a', conflicts: 1 }, { a: w(2, 17) })).toBeNull();
  });
  it('位置が無い・壊れていれば null（fieldSeenCursorOf と同じ）', () => {
    expect(fieldForcedSeenOf({ workId: 'a' }, {})).toBeNull();
  });
});
