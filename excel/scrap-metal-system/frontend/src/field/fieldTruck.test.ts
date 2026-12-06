import { describe, expect, it } from 'vitest';
import { FIELD_COPY } from './fieldCopy';
import { GOMI_PRODUCT_ID, type FieldRow } from './fieldModel';
import {
  fieldCopyUpValue, fieldCellSourceGlyph, fieldTareClearable, fieldTruckTakenAt, fieldMarksOnClose, fieldMovedRowKey, fieldTakeSlotView, fieldTruckCardView, fieldTruckChipText, fieldTruckFocusTarget, fieldTruckLabel, fieldTruckTarget, fieldTruckWaitingText,
  type FieldTruckMarks,
} from './fieldTruck';

const row = (key: string, gross = '', tare = '0', over: Partial<FieldRow> = {}): FieldRow => ({
  key, readingId: null, lineId: null, productId: '1', productName: '鉄', gross, tare, dustRate: '0', deduction: '0', ...over,
});
const scale = (value: number, seq = 1) => ({ kind: 'scale' as const, source: 'truck' as const, seq, value });
const can = () => true;
const copy = FIELD_COPY.ja;

describe('次に入れる格', () => {
  it('皮重待ちの行が先。手打ちの総重量は皮重待ちにしない', () => {
    const marks: FieldTruckMarks = { b: { gross: scale(5620) } };
    expect(fieldTruckTarget([row('a', '100'), row('b', '5620'), row('c')], marks, can, true))
      .toEqual({ rowKey: 'b', row: 1, col: 2, field: 'tare' });
    expect(fieldTruckTarget([row('a', '100'), row('b', '5620'), row('c')], {}, can, true))
      .toEqual({ rowKey: 'c', row: 2, col: 1, field: 'gross' });
  });
  it('皮重 0 は空。皮重が入れば待ちを終わる', () => {
    const marks: FieldTruckMarks = { a: { gross: scale(5620) } };
    expect(fieldTruckTarget([row('a', '5620', '0')], marks, can, true)?.field).toBe('tare');
    expect(fieldTruckTarget([row('a', '5620', '2180')], marks, can, true)).toEqual({ rowKey: null, row: 1, col: 1, field: 'gross' });
  });
  it('総重量を手で直したら印は嘘になる（皮重待ちにしない）', () => {
    expect(fieldTruckTarget([row('a', '5000')], { a: { gross: scale(5620) } }, can, false)).toBeNull();
  });
  it('ゴミの行は行き先にしない。直せない行も飛ばす。足せなければ null', () => {
    const gomi = row('g', '', '0', { productId: GOMI_PRODUCT_ID, productName: 'ゴミ' });
    expect(fieldTruckTarget([gomi], {}, can, false)).toBeNull();
    expect(fieldTruckTarget([row('a'), row('b')], {}, (r) => r.key !== 'a', false)?.rowKey).toBe('b');
    expect(fieldTruckTarget([gomi], {}, can, true)).toEqual({ rowKey: null, row: 0, col: 1, field: 'gross' });
  });
});

describe('皮重待ちの札', () => {
  it('大秤から入れた行だけ。手打ち・小秤は出さない', () => {
    expect(fieldTruckWaitingText([row('a', '5620')], { a: { gross: scale(5620) } })).toBe('5,620');
    expect(fieldTruckWaitingText([row('a', '5620')], {})).toBeNull();
    expect(fieldTruckWaitingText([row('a', '5620', '2180')], { a: { gross: scale(5620) } })).toBeNull();
  });
});

describe('上の皮重と同じ', () => {
  it('上の行に皮重があり、この行の総重量が空の時だけ', () => {
    const up = row('a', '5620', '2180');
    expect(fieldCopyUpValue([up, row('b')], {}, row('b'), 'gross')).toBe(2180);
    expect(fieldCopyUpValue([up, row('b', '100')], {}, row('b', '100'), 'gross')).toBeNull();
    expect(fieldCopyUpValue([up, row('b')], {}, row('b'), 'tare')).toBeNull();
    expect(fieldCopyUpValue([row('a', '5620'), row('b')], {}, row('b'), 'gross')).toBeNull();
    expect(fieldCopyUpValue([up], {}, up, 'gross')).toBeNull();
  });
  it('まだ足していない行でも出す（空行を押した直後）', () => {
    expect(fieldCopyUpValue([row('a', '5620', '2180')], {}, row('new'), 'gross')).toBe(2180);
  });
});

describe('「決定」の印', () => {
  it('大秤の取り入れ→秤の印。小秤は印を付けない', () => {
    const r = fieldMarksOnClose(undefined, { gross: '5620', tare: '0' }, { source: 'truck', seq: 7, field: 'gross' }, false);
    expect(r.marks.gross).toEqual({ kind: 'scale', source: 'truck', seq: 7, value: 5620 });
    expect(r.discardSeqs).toEqual([]);
    expect(fieldMarksOnClose(undefined, { gross: '128', tare: '0' }, { source: 'small', seq: 7, field: 'gross' }, false).marks.gross).toBeUndefined();
  });
  it('手で打ち直した→印を外して読み値を返す', () => {
    const r = fieldMarksOnClose({ gross: scale(5620, 7) }, { gross: '5000', tare: '0' }, null, false);
    expect(r.marks.gross).toBeUndefined();
    expect(r.discardSeqs).toEqual([7]);
  });
  it('変えていない→そのまま。返さない', () => {
    const r = fieldMarksOnClose({ gross: scale(5620, 7) }, { gross: '5620.0', tare: '0' }, null, false);
    expect(r.marks.gross).toEqual(scale(5620, 7));
    expect(r.discardSeqs).toEqual([]);
  });
  it('別の読み値を取り直した→前の読み値を返す', () => {
    const r = fieldMarksOnClose({ gross: scale(5620, 7) }, { gross: '5630', tare: '0' }, { source: 'truck', seq: 8, field: 'gross' }, false);
    expect(r.marks.gross).toEqual(scale(5630, 8));
    expect(r.discardSeqs).toEqual([7]);
  });
  it('複写→複写の印（読み値は返すものが無い）', () => {
    const r = fieldMarksOnClose(undefined, { gross: '2180', tare: '0' }, null, true);
    expect(r.marks.gross).toEqual({ kind: 'copy', value: 2180 });
    expect(r.discardSeqs).toEqual([]);
  });
  it('皮重の取り入れで総重量の印を消さない', () => {
    const r = fieldMarksOnClose({ gross: scale(5620, 7) }, { gross: '5620', tare: '2180' }, { source: 'truck', seq: 8, field: 'tare' }, false);
    expect(r.marks).toEqual({ gross: scale(5620, 7), tare: scale(2180, 8) });
  });
});

describe('来源の小札', () => {
  it('⚖・複・手打ちは無し・直したら消える', () => {
    expect(fieldCellSourceGlyph(row('a', '5620'), { a: { gross: scale(5620) } }, 'gross', FIELD_COPY.ja)).toBe('⚖');
    expect(fieldCellSourceGlyph(row('a', '2180'), { a: { gross: { kind: 'copy', value: 2180 } } }, 'gross', FIELD_COPY.ja)).toBe('複');
    expect(fieldCellSourceGlyph(row('a', '5620'), {}, 'gross', FIELD_COPY.ja)).toBeNull();
    expect(fieldCellSourceGlyph(row('a', '5000'), { a: { gross: scale(5620) } }, 'gross', FIELD_COPY.ja)).toBeNull();
    // 複写の字は画面の言語（審計 07 #7）・⚖ は全言語同じ
    expect(fieldCellSourceGlyph(row('a', '2180'), { a: { gross: { kind: 'copy', value: 2180 } } }, 'gross', FIELD_COPY.zh)).toBe('复');
    expect(fieldCellSourceGlyph(row('a', '2180'), { a: { gross: { kind: 'copy', value: 2180 } } }, 'gross', FIELD_COPY.en)).toBe('Copy');
    expect(fieldCellSourceGlyph(row('a', '5620'), { a: { gross: scale(5620) } }, 'gross', FIELD_COPY.vi)).toBe('⚖');
  });
});

describe('読み値の札', () => {
  const label = '1行目 総重量';
  it('押せるのは 安定＋行き先あり・揺れ＋行き先あり だけ', () => {
    expect(fieldTruckCardView({ kind: 'ready', text: '5,620' }, label, {}, copy)).toMatchObject({ tone: 'ready', value: '5,620', pressable: true });
    expect(fieldTruckCardView({ kind: 'ready', text: '5,620' }, label, {}, copy).to).toContain(label);
    expect(fieldTruckCardView({ kind: 'moving', text: '3,210' }, label, {}, copy).pressable).toBe(true);
    expect(fieldTruckCardView({ kind: 'moving', text: '3,210' }, null, {}, copy).pressable).toBe(false);
    for (const kind of ['offline', 'stepUnset', 'zero', 'taken', 'noRow'] as const) {
      expect(fieldTruckCardView({ kind, text: '1' }, label, {}, copy).pressable).toBe(false);
    }
  });
  it('🔴 線が切れたら古い数を見せない', () => {
    expect(fieldTruckCardView({ kind: 'offline' }, label, {}, copy)).toMatchObject({ value: '—', to: copy.truckOffline });
  });
});

describe('鍵盤が開いている間の行き先・札の字', () => {
  it('開いている格。ダスト・重量引は行き先なし。ゴミは番号なし', () => {
    const rows = [row('a', '100'), row('b')];
    expect(fieldTruckFocusTarget(rows, 'b', 'tare')).toEqual({ rowKey: 'b', row: 1, col: 2, field: 'tare' });
    expect(fieldTruckFocusTarget(rows, 'b', 'dustRate')).toBeNull();
    expect(fieldTruckLabel({ rowKey: 'b', row: 1, col: 2, field: 'tare' }, copy)).toBe('2 行目 皮重');
    const gomi = row('g', '', '0', { productId: GOMI_PRODUCT_ID });
    expect(fieldTruckLabel(fieldTruckFocusTarget([...rows, gomi], 'g', 'gross')!, copy)).toContain(copy.gomiName);
  });
});

describe('標签の札', () => {
  const marks: FieldTruckMarks = { a: { gross: scale(5620) } };
  const rows = [row('a', '5620')];
  it('新規・入力中だけ。送信後・差し戻し・内場から回ってきた来場は元の札', () => {
    expect(fieldTruckChipText({ status: 'input', fromOffice: false }, rows, marks, '皮重待ち')).toBe('皮重待ち 5,620');
    expect(fieldTruckChipText({ status: 'new', fromOffice: false }, rows, marks, '皮重待ち')).toBe('皮重待ち 5,620');
    expect(fieldTruckChipText({ status: 'sent', fromOffice: false }, rows, marks, '皮重待ち')).toBeNull();
    expect(fieldTruckChipText({ status: 'back', fromOffice: false }, rows, marks, '皮重待ち')).toBeNull();
    expect(fieldTruckChipText({ status: 'input', fromOffice: true }, rows, marks, '皮重待ち')).toBeNull();
  });
});

describe('鍵盤の「↓」', () => {
  const one = (o = {}) => ({ enabled: true, connected: true, value: 3210, stable: false, seq: 1, taken: false, ageMs: 1, step: 10, ...o });
  it('🔴 大秤の揺れ＝押せる（予約）・予約中は待ち。小秤の揺れは今のまま「手で入力」', () => {
    expect(fieldTakeSlotView('truck', 'gross', one(), false, null)).toMatchObject({ state: 'moving', text: '3,210' });
    expect(fieldTakeSlotView('truck', 'gross', one(), true, null).state).toBe('wait');
    expect(fieldTakeSlotView('small', 'gross', one(), false, null).state).toBe('manual');
  });
  it('安定・取り済み・切断・ダスト欄', () => {
    expect(fieldTakeSlotView('truck', 'tare', one({ stable: true }), false, null)).toMatchObject({ state: 'ready', text: '3,210' });
    expect(fieldTakeSlotView('truck', 'tare', one({ stable: true, taken: true }), false, null).state).toBe('taken');
    expect(fieldTakeSlotView('truck', 'gross', one({ connected: false }), false, null).state).toBe('manual');
    expect(fieldTakeSlotView('truck', 'gross', one({ value: 0 }), false, null).state).toBe('manual');
    expect(fieldTakeSlotView('truck', 'dustRate', one({ stable: true }), false, null).state).toBe('manual');
  });
});

describe('書けて行のキーが変わった時', () => {
  it('新しく現れた同じ総重量の行へ。同じキーが残っていれば引き継がない', () => {
    const before = [row('a', '100')];
    expect(fieldMovedRowKey(before, [row('a', '100'), row('x1', '5620.0')], row('local:1', '5620'))).toBe('x1');
    expect(fieldMovedRowKey(before, [row('a', '100'), row('local:1', '5620')], row('local:1', '5620'))).toBeNull();
    expect(fieldMovedRowKey(before, [row('a', '100')], row('local:1', '5620'))).toBeNull();
    // 新しく現れても総重量が違う行は別の行（取り違えない）
    expect(fieldMovedRowKey(before, [row('a', '100'), row('x1', '3210')], row('local:1', '5620'))).toBeNull();
  });
  // Codex #1563: 同じ総重量の新しい行を 2 つ続けて書くと、2 つ目の返事には 1 つ目の行も載っている（後端は順に書く）
  it('🔴 書けた読取が分かればそれで選ぶ。同じ重さの行が先に居ても取り違えない', () => {
    const after = [row('a', '100'), { ...row('x1', '30'), readingId: 'x1' }, { ...row('x2', '30'), readingId: 'x2' }];
    expect(fieldMovedRowKey([row('a', '100')], after, row('local:2', '30'), { readingId: 'x2' })).toBe('x2');
    expect(fieldMovedRowKey([row('a', '100')], after, row('local:2', '30'), { readingId: 'zz' })).toBeNull(); // 見つからなければ当てずっぽうにしない
  });
  it('🔴 読取が分からない時は、別の行が既に引き取った行を選ばない', () => {
    const after = [row('a', '100'), row('x1', '30'), row('x2', '30')];
    expect(fieldMovedRowKey([row('a', '100')], after, row('local:2', '30'), { claimed: new Set(['x1']) })).toBe('x2');
  });
});

describe('札の表示（11-07 草稿）', () => {
  const copy = FIELD_COPY.ja;
  const view = (band: Parameters<typeof fieldTruckCardView>[0], o: Parameters<typeof fieldTruckCardView>[2] = {}) => fieldTruckCardView(band, '1 行目 総重量', o, copy);
  it('安定＝押せる。行き先と「押すと入る」', () => {
    expect(view({ kind: 'ready', text: '5,620' })).toMatchObject({ tone: 'ready', value: '5,620', to: '→ 1 行目 総重量', hint: copy.truckPress, pressable: true });
  });
  it('🔴 打ちかけがあれば block（読み値があっても押せない・数は見せる）', () => {
    expect(view({ kind: 'ready', text: '5,620' }, { blocked: true })).toMatchObject({ tone: 'block', value: '5,620', to: copy.truckBlock, pressable: false });
    expect(view({ kind: 'moving', text: '3,210' }, { blocked: true }).pressable).toBe(false);
    expect(view({ kind: 'zero', text: '0' }, { blocked: true }).tone).toBe('zero');
  });
  it('🔴 失敗は赤で押せる。読み値が別の状態なら失敗を引きずらない', () => {
    expect(view({ kind: 'ready', text: '5,620' }, { failed: true })).toMatchObject({ tone: 'fail', to: copy.truckFail, hint: copy.truckFailB, pressable: true });
    expect(view({ kind: 'zero', text: '0' }, { failed: true }).tone).toBe('zero');
  });
  it('予約は秒読み・押せる（もう一度で取消）', () => {
    expect(view({ kind: 'reserved', text: '3,210' }, { leftSec: 12 })).toMatchObject({ tone: 'reserved', hint: copy.truckWaitB, pressable: true, leftPct: 60 });
    expect(view({ kind: 'reserved', text: '3,210' }, { leftSec: 12 }).to).toContain('12');
  });
  it('入れた先が分かれば「✓ 1 行目 総重量へ」・別の端末なら行を言わない。押せない', () => {
    expect(fieldTruckCardView({ kind: 'taken', text: '5,620' }, null, { takenAt: '1 行目 総重量' }, copy)).toMatchObject({ tone: 'taken', pressable: false });
    expect(fieldTruckCardView({ kind: 'taken', text: '5,620' }, null, { takenAt: '1 行目 総重量' }, copy).to).toContain('1 行目 総重量');
    expect(fieldTruckCardView({ kind: 'taken', text: '5,620' }, null, {}, copy).to).toBe(copy.truckTaken);
  });
  it('予約が時間切れの後は言う（次に押すまで）', () => {
    expect(view({ kind: 'moving', text: '3,210' }, { ended: true }).hint).toBe(copy.truckReserveEnd);
  });
  it('🔴 直前・揺れの値（PC の開単頁だけ）は外場では押させない', () => {
    expect(view({ kind: 'justLeft', text: '5,620' } as Parameters<typeof fieldTruckCardView>[0])).toMatchObject({ tone: 'zero', pressable: false });
    expect(view({ kind: 'swing', text: '5,620' } as Parameters<typeof fieldTruckCardView>[0])).toMatchObject({ tone: 'zero', pressable: false });
  });
  it('行が無ければ押せない・出口を言う。切れたら数を出さない', () => {
    expect(fieldTruckCardView({ kind: 'noRow', text: '5,620' }, null, {}, copy)).toMatchObject({ tone: 'noRow', to: copy.truckNoRow, hint: copy.truckNoRowB, pressable: false });
    expect(view({ kind: 'offline' })).toMatchObject({ tone: 'off', value: '—', to: copy.truckOffline, hint: copy.truckOfflineB, pressable: false });
  });
});

describe('札の周りの判断', () => {
  const r = (over: Partial<FieldRow>): FieldRow => ({ ...row('x'), ...over });
  it('🔴 皮重の × は秤で入れた時だけ・打っている間は無い', () => {
    const row = r({ key: 'k', gross: '5620', tare: '2180' });
    const marks = { k: { tare: { kind: 'scale' as const, source: 'truck' as const, seq: 2180, value: 2180 } } };
    expect(fieldTareClearable(row, marks, true, false)).toBe(true);
    expect(fieldTareClearable(row, {}, true, false)).toBe(false);
    expect(fieldTareClearable(row, marks, false, false)).toBe(false);
    expect(fieldTareClearable(row, marks, true, true)).toBe(false);
    expect(fieldTareClearable({ ...row, tare: '7' }, marks, true, false)).toBe(false);
    // 写し（上の皮重と同じ）の皮重は秤の読みではないので × を出さない
    expect(fieldTareClearable(row, { k: { tare: { kind: 'copy' as const, value: 2180 } } }, true, false)).toBe(false);
  });
  it('来源の字は総重量にも皮重にも', () => {
    const row = r({ key: 'k', gross: '5620', tare: '2180' });
    const marks = { k: { gross: { kind: 'copy' as const, value: 5620 }, tare: { kind: 'scale' as const, source: 'truck' as const, seq: 2180, value: 2180 } } };
    expect(fieldCellSourceGlyph(row, marks, 'gross', FIELD_COPY.ja)).toBe('複');
    expect(fieldCellSourceGlyph(row, marks, 'tare', FIELD_COPY.ja)).toBe('⚖');
    expect(fieldCellSourceGlyph(row, {}, 'tare', FIELD_COPY.ja)).toBeNull();
  });
  it('読み値の入れ先を印から引く', () => {
    const rows = [r({ key: 'a', gross: '100' }), r({ key: 'k', gross: '5620' })];
    const marks = { k: { gross: { kind: 'scale' as const, source: 'truck' as const, seq: 5620, value: 5620 } } };
    expect(fieldTruckTakenAt(rows, marks, 5620, FIELD_COPY.ja)).toBe('2 行目 総重量');
    expect(fieldTruckTakenAt(rows, marks, 999, FIELD_COPY.ja)).toBeNull();
  });
});
