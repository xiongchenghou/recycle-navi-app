import { describe, expect, it } from 'vitest';
import type { ScaleOne } from '../api/scale';
import { scaleSourceOf, scalePillLayout, truckOfflineKey,
  RESERVE_TIMEOUT_MS, scaleCopyLine, scaleMarkValid, truckBand, truckCardShows, truckNextCol,
  truckAwaitingGross, truckMark, truckPressAction, truckRecentNow, truckReservationStep, truckTakenHere, truckTarget, truckTargetFor, truckWaiting, type TruckRow,
  TRUCK_MIN_KG, truckSmallKeyResets, truckSmallSlipKey,
} from './scaleTruckEntry';

const blank = (): TruckRow => ({ grossWeight: '', emptyWeight: '' });
const truck = (seq = 1, value = 5620) => ({ kind: 'scale' as const, source: 'truck' as const, seq, value });
const one = (over: Partial<ScaleOne> = {}): ScaleOne => ({
  enabled: true, connected: true, value: 5620, stable: true, seq: 9, taken: false, ageMs: 100, step: 10, ...over,
});

describe('裁定 215 ② 次に入れる格', () => {
  it('焦点が重量格ならその格が優先（買取・販売とも）', () => {
    const rows = [{ ...blank(), grossWeight: '5620', scaleMarks: { gross: truck() } }, blank()];
    expect(truckTarget(rows, false, { row: 1, col: 1 })).toEqual({ row: 1, col: 1, field: 'gross' });
    expect(truckTarget(rows, true, { row: 1, col: 2 })).toEqual({ row: 1, col: 2, field: 'tare' });
  });
  it('焦点が重量格でなければ計算する（品名欄に居ても）', () => {
    expect(truckTarget([blank()], false, { row: 0, col: 0 })).toEqual({ row: 0, col: 1, field: 'gross' });
    expect(truckTarget([blank()], false, null)).toEqual({ row: 0, col: 1, field: 'gross' });
  });
  it('買取: 秤から入れた総重量で皮重が空の行の皮重が先', () => {
    const rows = [{ ...blank(), grossWeight: '5620', scaleMarks: { gross: truck() } }, blank()];
    expect(truckTarget(rows, false, null)).toEqual({ row: 0, col: 2, field: 'tare' });
  });
  it('販売は逆: 皮重が先・皮重待ちの行は総重量', () => {
    expect(truckTarget([blank()], true, null)).toEqual({ row: 0, col: 2, field: 'tare' });
    const rows = [{ ...blank(), emptyWeight: '14040', scaleMarks: { tare: truck(1, 14040) } }, blank()];
    expect(truckTarget(rows, true, null)).toEqual({ row: 0, col: 1, field: 'gross' });
  });
  it('手打ちの行は皮重待ちと見なさない → 次の空行の総重量', () => {
    expect(truckTarget([{ ...blank(), grossWeight: '5620' }, blank()], false, null)).toEqual({ row: 1, col: 1, field: 'gross' });
  });
  it('秤の値を手で直した行（印と値が違う）も皮重待ちと見なさない', () => {
    const rows = [{ ...blank(), grossWeight: '5600', scaleMarks: { gross: truck() } }, blank()];
    expect(truckTarget(rows, false, null)).toEqual({ row: 1, col: 1, field: 'gross' });
  });
  it('複写で入れた総重量は皮重待ちに数える（連環の続き）', () => {
    const rows = [{ ...blank(), grossWeight: '4380', scaleMarks: { gross: { kind: 'copy' as const, value: 4380 } } }];
    expect(truckTarget(rows, false, null)).toEqual({ row: 0, col: 2, field: 'tare' });
  });
  it('入れられない行は飛ばす・全部埋まっていれば null', () => {
    expect(truckTarget([blank(), blank()], false, null, (i) => i === 1)).toEqual({ row: 1, col: 1, field: 'gross' });
    expect(truckTarget([{ ...blank(), grossWeight: '1' }], false, null)).toBeNull();
  });
  it('値が "5620.0" でも印と同じ数なら有効（表記の違いで誤解放しない）', () => {
    expect(scaleMarkValid({ ...blank(), grossWeight: '5620.0', scaleMarks: { gross: truck() } }, 'gross')).toBe(true);
    expect(scaleMarkValid({ ...blank(), grossWeight: '', scaleMarks: { gross: truck() } }, 'gross')).toBe(false);
  });
});

describe('裁定 215 ④ 光標の行き先', () => {
  it('買取: 総重量 → 同じ行の皮重・皮重 → ダスト', () => {
    expect(truckNextCol(1, false)).toBe(2);
    expect(truckNextCol(2, false)).toBe(3);
  });
  it('販売: 皮重 → 同じ行の総重量・総重量 → ダスト', () => {
    expect(truckNextCol(2, true)).toBe(1);
    expect(truckNextCol(1, true)).toBe(3);
  });
});

describe('裁定 215 ① 読み値の帯', () => {
  const t = { row: 0, col: 1, field: 'gross' as const };
  it('OFF は描かない', () => expect(truckBand(one({ enabled: false }), t, false).kind).toBe('hidden'));
  it('姿が無い・線が切れた → 未接続（古い数を見せない）', () => {
    expect(truckBand(null, t, false).kind).toBe('hidden');
    const band = truckBand(one({ connected: false }), t, false);
    expect(band.kind).toBe('offline');
    expect(band.text).toBeUndefined();
  });
  it('0 と下秤の -10 は トラック待ち', () => {
    expect(truckBand(one({ value: 0 }), t, false).kind).toBe('zero');
    expect(truckBand(one({ value: -10, stable: false }), t, false)).toEqual({ kind: 'zero', text: '-10' });
  });
  it('変動中は生の数・安定は切り下げた数', () => {
    expect(truckBand(one({ value: 1075, stable: false }), t, false)).toEqual({ kind: 'moving', text: '1,075' });
    expect(truckBand(one({ value: 1075 }), t, false)).toEqual({ kind: 'ready', text: '1,070' });
  });
  it('安定だが入れる行が無い', () => expect(truckBand(one(), null, false).kind).toBe('noRow'));
  it('取込済', () => expect(truckBand(one({ taken: true }), t, false).kind).toBe('taken'));
  it('予約中は安定待ち', () => expect(truckBand(one({ stable: false }), t, true).kind).toBe('reserved'));
  it('単位未設定は止めない', () => expect(truckBand(one({ step: null }), t, false).kind).toBe('stepUnset'));
});

describe('裁定 215 ③⑤ 押したとき', () => {
  const t = { row: 0, col: 1, field: 'gross' as const };
  it('安定＝取る・揺れ＝予約', () => {
    expect(truckPressAction(truckBand(one(), t, false), t)).toEqual({ do: 'take' });
    expect(truckPressAction(truckBand(one({ stable: false }), t, false), t)).toEqual({ do: 'reserve' });
  });
  it('0 のときは予約しない', () => {
    expect(truckPressAction(truckBand(one({ value: 0 }), t, false), t)).toEqual({ do: 'say', key: 'scale.err.zero' });
  });
  it('行が無ければ揺れていても予約しない', () => {
    expect(truckPressAction(truckBand(one({ stable: false }), null, false), null)).toEqual({ do: 'say', key: 'scale.err.noRow' });
    expect(truckPressAction(truckBand(one(), null, false), null)).toEqual({ do: 'say', key: 'scale.err.noRow' });
  });
  it('取込済: この単へ入れたなら入れ直しの出口を言う（読み値 1 つを 2 行へ入れない）', () => {
    expect(truckPressAction(truckBand(one({ taken: true }), t, false), t, true)).toEqual({ do: 'say', key: 'scale.err.takenRedo' });
  });
  it('取込済: 別の単へ入れた読み値なら、この単の Delete では返らないので出口を言わない', () => {
    expect(truckPressAction(truckBand(one({ taken: true }), t, false), t, false)).toEqual({ do: 'say', key: 'scale.err.taken' });
  });
  it('予約中にもう一度押しても何もしない', () => {
    expect(truckPressAction(truckBand(one({ stable: false }), t, true), t)).toEqual({ do: 'none' });
  });
  it('未接続は手入力へ', () => {
    expect(truckPressAction(truckBand(one({ connected: false }), t, false), t)).toEqual({ do: 'say', key: 'scale.manual.offline' });
  });
});

describe('裁定 215 ⑤ 予約の行方（実機: 460→670→1050→1070 変動 5 秒→1070 安定）', () => {
  it('揺れている間は待つ・安定で入れる', () => {
    expect(truckReservationStep(one({ value: 460, stable: false }), 500)).toEqual({ do: 'wait' });
    expect(truckReservationStep(one({ value: 1070 }), 7000)).toEqual({ do: 'fire' });
  });
  it('20 秒で取消', () => {
    expect(truckReservationStep(one({ stable: false }), RESERVE_TIMEOUT_MS - 1)).toEqual({ do: 'wait' });
    expect(truckReservationStep(one({ stable: false }), RESERVE_TIMEOUT_MS)).toEqual({ do: 'cancel', key: 'scale.reserve.timeout' });
  });
  it('秤が 0 に戻ると取消・下秤の -10 でも取消', () => {
    expect(truckReservationStep(one({ value: 0 }), 100)).toEqual({ do: 'cancel', key: 'scale.reserve.zero' });
    expect(truckReservationStep(one({ value: -10, stable: false }), 100)).toEqual({ do: 'cancel', key: 'scale.reserve.zero' });
  });
  it('下秤の後の 10・20 kg（空の帯）で止まっても入れない。30 kg からは車として入れる', () => {
    expect(truckReservationStep(one({ value: 20 }), 100)).toEqual({ do: 'cancel', key: 'scale.reserve.zero' });
    expect(truckReservationStep(one({ value: 10 }), 100)).toEqual({ do: 'cancel', key: 'scale.reserve.zero' });
    expect(truckReservationStep(one({ value: 30 }), 100)).toEqual({ do: 'fire' });
  });
  it('線が切れたら取消', () => {
    expect(truckReservationStep(one({ connected: false }), 100)).toEqual({ do: 'cancel', key: 'scale.reserve.offline' });
    expect(truckReservationStep(null, 100)).toEqual({ do: 'cancel', key: 'scale.reserve.offline' });
  });
  it('別の窓が先に取った（読み値 1 つを 2 行へ入れない）', () => {
    expect(truckReservationStep(one({ taken: true }), 100)).toEqual({ do: 'cancel', key: 'scale.err.taken' });
  });
});

describe('裁定 215 ⑦ 上と同じ', () => {
  const rows: TruckRow[] = [{ grossWeight: '5620', emptyWeight: '4380' }, blank()];
  it('買取: 2 行目の総重量へ上の皮重', () => {
    expect(scaleCopyLine(rows, { row: 1, col: 1, field: 'gross' }, false)).toEqual({ row: 1, col: 1, field: 'gross', value: 4380, labelField: 'tare' });
  });
  it('販売: 上の総重量', () => {
    expect(scaleCopyLine(rows, { row: 1, col: 2, field: 'tare' }, true)).toEqual({ row: 1, col: 2, field: 'tare', value: 5620, labelField: 'gross' });
  });
  it('1 行目・入る先が埋まっている・上が空なら出さない', () => {
    expect(scaleCopyLine(rows, { row: 0, col: 1, field: 'gross' }, false)).toBeNull();
    expect(scaleCopyLine([rows[0], { grossWeight: '1', emptyWeight: '' }], { row: 1, col: 1, field: 'gross' }, false)).toBeNull();
    expect(scaleCopyLine([blank(), blank()], { row: 1, col: 1, field: 'gross' }, false)).toBeNull();
  });
  it('対象が無ければ null', () => expect(scaleCopyLine(rows, null, false)).toBeNull());
});

describe('裁定 215 ⑧ 標签の状態位', () => {
  it('買取: 皮重待ちと総重量', () => {
    expect(truckWaiting([{ ...blank(), grossWeight: '5620', scaleMarks: { gross: truck() } }], false))
      .toEqual({ field: 'tare', text: '5,620' });
  });
  it('販売: 総重量待ちと皮重', () => {
    expect(truckWaiting([{ ...blank(), emptyWeight: '14040', scaleMarks: { tare: truck(1, 14040) } }], true))
      .toEqual({ field: 'gross', text: '14,040' });
  });
  it('手打ち・皮重が入った行・印が無い標签は出さない', () => {
    expect(truckWaiting([{ ...blank(), grossWeight: '5620' }], false)).toBeNull();
    expect(truckWaiting([{ grossWeight: '5620', emptyWeight: '4380', scaleMarks: { gross: truck() } }], false)).toBeNull();
    expect(truckWaiting([blank()], false)).toBeNull();
  });
});

describe('札を付けるか', () => {
  const t = { row: 1, col: 1, field: 'gross' as const };
  it('重量格に居れば秤の姿を問わず付ける', () => {
    expect(truckCardShows({ band: 'zero', target: t, focus: { row: 1, col: 1 }, hasCopy: false })).toBe(true);
    expect(truckCardShows({ band: 'offline', target: t, focus: { row: 1, col: 2 }, hasCopy: false })).toBe(true);
  });
  it('重量格に居なければ、車が秤にいる間だけ', () => {
    expect(truckCardShows({ band: 'ready', target: t, focus: null, hasCopy: false })).toBe(true);
    expect(truckCardShows({ band: 'moving', target: t, focus: null, hasCopy: false })).toBe(true);
    expect(truckCardShows({ band: 'reserved', target: t, focus: null, hasCopy: false })).toBe(true);
    expect(truckCardShows({ band: 'zero', target: t, focus: null, hasCopy: true })).toBe(false);
    expect(truckCardShows({ band: 'offline', target: t, focus: null, hasCopy: true })).toBe(false);
  });
  it('取込済でも複写できるなら付ける（連環の 2 行目）', () => {
    expect(truckCardShows({ band: 'taken', target: t, focus: null, hasCopy: true })).toBe(true);
    expect(truckCardShows({ band: 'taken', target: t, focus: null, hasCopy: false })).toBe(false);
  });
  it('札が隠す欄（同じ行のダスト・重量引）に居るときは出さない', () => {
    expect(truckCardShows({ band: 'ready', target: t, focus: { row: 1, col: 3 }, hasCopy: false })).toBe(false);
    expect(truckCardShows({ band: 'ready', target: t, focus: { row: 1, col: 4 }, hasCopy: false })).toBe(false);
    expect(truckCardShows({ band: 'ready', target: t, focus: { row: 0, col: 3 }, hasCopy: false })).toBe(true);
  });
  it('行き先が無ければ出さない', () => {
    expect(truckCardShows({ band: 'noRow', target: null, focus: null, hasCopy: false })).toBe(false);
  });
});

describe('裁定 215 この読み値はこの単のどの格へ入ったか', () => {
  const rows: TruckRow[] = [
    { ...blank(), grossWeight: '1070', emptyWeight: '900', scaleMarks: { gross: truck(5, 1070), tare: truck(6, 900) } },
    { ...blank(), grossWeight: '900', scaleMarks: { gross: { kind: 'copy', value: 900 } } },
  ];
  it('印の seq で探す', () => {
    expect(truckTakenHere(rows, 5)).toEqual({ row: 0, col: 1, field: 'gross' });
    expect(truckTakenHere(rows, 6)).toEqual({ row: 0, col: 2, field: 'tare' });
  });
  it('🔴 別の単で取った読み値はここに無い（前の取り入れの場所を言わない）', () => {
    expect(truckTakenHere(rows, 7)).toBeNull();
    expect(truckTakenHere(rows, null)).toBeNull();
    expect(truckTakenHere(undefined, 5)).toBeNull();
  });
  it('手で変えて嘘になった印は数えない', () => {
    expect(truckTakenHere([{ ...rows[0], emptyWeight: '880' }], 6)).toBeNull();
  });
});

describe('裁定 215 販売の皮重先取り: 総重量待ちは負の正味と言わない', () => {
  it('秤・複写の皮重だけで総重量が空なら待ち', () => {
    expect(truckAwaitingGross({ ...blank(), emptyWeight: '5620', scaleMarks: { tare: truck() } })).toBe(true);
    expect(truckAwaitingGross({ ...blank(), emptyWeight: '5620', scaleMarks: { tare: { kind: 'copy', value: 5620 } } })).toBe(true);
  });
  it('🔴 手打ちの皮重は今までどおり（開関 OFF の画面を変えない）', () => {
    expect(truckAwaitingGross({ ...blank(), emptyWeight: '5620' })).toBe(false);
  });
  it('総重量が入ったら待ちではない（本当に負なら赤のまま）', () => {
    expect(truckAwaitingGross({ grossWeight: '100', emptyWeight: '5620', scaleMarks: { tare: truck() } })).toBe(false);
  });
  it('印が嘘になったら待ちではない', () => {
    expect(truckAwaitingGross({ ...blank(), emptyWeight: '880', scaleMarks: { tare: truck() } })).toBe(false);
  });
});

describe('裁定 215 秤の印', () => {
  it('印は大秤だけ（小秤は今までどおり皮重待ちにしない）', () => {
    expect(truckMark('truck', 7, 5620)).toEqual({ kind: 'scale', source: 'truck', seq: 7, value: 5620 });
    expect(truckMark('small', 7, 128)).toBeNull();
  });
});

describe('裁定 228 F8・F9 の行き先', () => {
  const row = (grossWeight = '', emptyWeight = '') => ({ grossWeight, emptyWeight });
  it('🔴 光標の行のその格。列は問わない（品名に居ても）', () => {
    expect(truckTargetFor('gross', [row(), row()], { row: 1, col: 0 })).toEqual({ row: 1, col: 1, field: 'gross' });
    expect(truckTargetFor('tare', [row('5620'), row()], { row: 0, col: 1 })).toEqual({ row: 0, col: 2, field: 'tare' });
  });
  it('🔴 光標がその格の上なら上書き', () => {
    expect(truckTargetFor('gross', [row('5620')], { row: 0, col: 1 })).toEqual({ row: 0, col: 1, field: 'gross' });
  });
  it('🔴 光標の行が埋まっていて光標が別の列なら消さない: 次の空きへ', () => {
    expect(truckTargetFor('gross', [row('5620', '2180'), row()], { row: 0, col: 0 })).toEqual({ row: 1, col: 1, field: 'gross' });
    expect(truckTargetFor('tare', [row('5620', '2180'), row('3000')], { row: 0, col: 1 })).toEqual({ row: 1, col: 2, field: 'tare' });
  });
  it('光標が無い: 総重量は最初の空き・皮重は総重量があって皮重が空の行 → 両方空の行', () => {
    expect(truckTargetFor('gross', [row('1'), row()], null)).toEqual({ row: 1, col: 1, field: 'gross' });
    expect(truckTargetFor('tare', [row('5620'), row()], null)).toEqual({ row: 0, col: 2, field: 'tare' });
    expect(truckTargetFor('tare', [row('5620', '1'), row()], null)).toEqual({ row: 1, col: 2, field: 'tare' });
  });
  it('使えない行は飛ばす・どこも埋まっていれば null', () => {
    expect(truckTargetFor('gross', [row(), row()], null, (i) => i === 1)).toEqual({ row: 1, col: 1, field: 'gross' });
    expect(truckTargetFor('gross', [row('1', '1')], null)).toBeNull();
    expect(truckTargetFor('tare', [row('1', '1')], null)).toBeNull();
  });
});

describe('来源の胶囊（D 草稿 Gn96tUfX5TjsiT8LPHp64r・大王 11-08）', () => {
  it('scaleSourceOf: 秤・複・手打ち（null）・値が変われば null・時刻は持っていれば返す', () => {
    const row = (g: string, mark?: object) => ({ grossWeight: g, emptyWeight: '', scaleMarks: mark ? { gross: mark } : undefined }) as never;
    expect(scaleSourceOf(row('3050', { kind: 'scale', source: 'truck', seq: 1, value: 3050, at: 5 }), 'gross')).toEqual({ kind: 'scale', at: 5 });
    expect(scaleSourceOf(row('3050', { kind: 'copy', value: 3050 }), 'gross')).toEqual({ kind: 'copy', at: null });
    expect(scaleSourceOf(row('3050'), 'gross')).toBeNull();
    expect(scaleSourceOf(row('3060', { kind: 'scale', source: 'truck', seq: 1, value: 3050 }), 'gross')).toBeNull();
  });
  it('scaleSourceOf: 入れた後に手で直した（scaleWas）→「秤→手」・元へ戻した→秤・空にした→null（第 3 条〔仮番〕）', () => {
    const row = (g: string, was?: number | 'copy') => ({ grossWeight: g, emptyWeight: '', scaleWas: was === undefined ? undefined : { gross: was } }) as never;
    expect(scaleSourceOf(row('3060', 3050), 'gross')).toEqual({ kind: 'edited', at: null, was: 3050 });
    expect(scaleSourceOf(row('3060', 'copy'), 'gross')).toEqual({ kind: 'edited', at: null, was: 'copy' });
    expect(scaleSourceOf(row('3050.0', 3050), 'gross')).toEqual({ kind: 'scale', at: null });
    expect(scaleSourceOf(row('', 3050), 'gross')).toBeNull();
    expect(scaleSourceOf(row('3060'), 'gross')).toBeNull();
    expect(scaleSourceOf(row('3060', Number.NaN), 'gross')).toBeNull();
  });
  it('truckMark は時刻を渡したときだけ持つ', () => {
    expect(truckMark('truck', 7, 5620, 99)).toEqual({ kind: 'scale', source: 'truck', seq: 7, value: 5620, at: 99 });
  });
  it('scalePillLayout: 入れば数字の 4px 左・狭ければ点・点も無理なら出さない（数字の位置は変えない）', () => {
    expect(scalePillLayout(160, 50)).toEqual({ mode: 'pill', right: 28 + 50 + 4 });
    expect(scalePillLayout(28 + 50 + 8 + 10, 50)).toEqual({ mode: 'dot', right: 28 + 50 + 3 });
    expect(scalePillLayout(28 + 50 + 8 + 5, 50)).toEqual({ mode: 'none', right: 0 });
    expect(scalePillLayout(28 + 50 + 8 + 30, 50, 40).mode).toBe('dot');
    // 実測の余白を使う（pr-6＝24・border 1 → band 25）
    expect(scalePillLayout(160, 50, 20, { band: 25, padLeft: 9 })).toEqual({ mode: 'pill', right: 25 + 50 + 4 });
    // 数字の幅が測れない（0）なら推測で置かない
    expect(scalePillLayout(160, 0)).toEqual({ mode: 'none', right: 0 });
    expect(scalePillLayout(160, Number.NaN)).toEqual({ mode: 'none', right: 0 });
  });
});

describe('truckOfflineKey（11-09 USB の差し口替えで COM3→COM4）', () => {
  it('機械の知らせがあれば理由を言う・無ければ今までどおり未接続', () => {
    expect(truckOfflineKey(one({ connected: false, line: 'SEARCHING' }))).toBe('scale.band.searching');
    expect(truckOfflineKey(one({ connected: false, line: 'NOT_FOUND' }))).toBe('scale.band.notFound');
    expect(truckOfflineKey(one({ connected: false, line: null }))).toBe('scale.band.offline');
    expect(truckOfflineKey(one({ connected: false }))).toBe('scale.band.offline');
    expect(truckOfflineKey(null)).toBe('scale.band.offline');
  });
});

describe('大秤データ活用 第 1・2 条: 直前の安定値・揺れの値（PC の帯だけ・外場は今のまま）', () => {
  const t = { row: 0, col: 1, field: 'gross' as const };
  const left = { value: 5627, seq: 7, agoMs: 4_000, remainMs: 56_000 };
  const sway = { min: 5560, max: 5690, mode: 5627 };

  it('第 4 引数を渡さない（外場）は直前・揺れを見ない: 今までと同じ帯', () => {
    expect(truckBand(one({ value: 0, justLeft: left }), t, false)).toEqual({ kind: 'zero', text: '0' });
    expect(truckBand(one({ stable: false, swing: sway }), t, false).kind).toBe('moving');
  });
  it('直前: 0 付近へ戻っても直前の安定値を切り下げて出す（予約中は出さない）', () => {
    const band = truckBand(one({ value: 0, stable: true, justLeft: left }), t, false, true);
    expect(band).toEqual({ kind: 'justLeft', text: '5,620', recent: { mode: 'JUST_LEFT', seq: 7, value: 5627, text: '5,620', agoMs: 4_000 } });
    expect(truckBand(one({ value: 0, justLeft: left }), t, true, true).kind).toBe('zero');
  });
  it('直前は次の車が乗る前だけ: 後端が消したら（null）普段の帯', () => {
    expect(truckBand(one({ value: 0, justLeft: null }), t, false, true).kind).toBe('zero');
  });
  it('直前がまだ届いていても秤に 20 kg を超える重さが乗っていれば出さない（後端の消し忘れ・遅れに頼らない・A #1588 変異）', () => {
    expect(truckBand(one({ value: 20, stable: true, justLeft: left }), t, false, true).kind).toBe('justLeft');
    expect(truckBand(one({ value: 21, stable: true, justLeft: left }), t, false, true)).toEqual({ kind: 'ready', text: '20' });
    expect(truckBand(one({ value: 3200, stable: false, justLeft: left }), t, false, true).kind).toBe('moving');
  });
  it('揺れ: 不安定で swing が来ている → 一番長く出ていた値（切り下げ）と幅', () => {
    const band = truckBand(one({ value: 5650, stable: false, swing: sway }), t, false, true);
    expect(band).toEqual({ kind: 'swing', text: '5,650',
      recent: { mode: 'UNSTABLE', value: 5627, text: '5,620', minText: '5,560', maxText: '5,690' } });
  });
  it('揺れ: 予約中は予約の帯のまま（予約が勝つ）・安定したら普段の ready', () => {
    expect(truckBand(one({ stable: false, swing: sway }), t, true, true).kind).toBe('reserved');
    expect(truckBand(one({ stable: true, swing: sway }), t, false, true).kind).toBe('ready');
  });
  it('線が切れた・刻み未定は直前・揺れより先', () => {
    expect(truckBand(one({ connected: false, justLeft: left }), t, false, true).kind).toBe('offline');
    expect(truckBand(one({ step: null, swing: sway, stable: false }), t, false, true).kind).toBe('stepUnset');
  });
  it('押すと直前・揺れの値を取る（行が無ければ言うだけ）', () => {
    const jl = truckBand(one({ value: 0, justLeft: left }), t, false, true);
    expect(truckPressAction(jl, t)).toEqual({ do: 'take', recent: jl.recent });
    expect(truckPressAction(jl, null)).toEqual({ do: 'say', key: 'scale.err.noRow' });
    const sw = truckBand(one({ stable: false, swing: sway }), t, false, true);
    expect(truckPressAction(sw, t)).toEqual({ do: 'take', recent: sw.recent });
  });
  it('札は直前・揺れの間も行き先の行へ付く', () => {
    expect(truckCardShows({ band: 'justLeft', target: t, focus: null, hasCopy: false })).toBe(true);
    expect(truckCardShows({ band: 'swing', target: t, focus: null, hasCopy: false })).toBe(true);
  });
  it('印に取り方を残す（普通の取り入れには付けない）', () => {
    expect(truckMark('truck', 7, 5620, 1, 3, 'JUST_LEFT')).toEqual({ kind: 'scale', source: 'truck', seq: 7, value: 5620, at: 1, takeId: 3, mode: 'JUST_LEFT' });
    expect(truckMark('truck', 7, 5620, 1, 3)).toEqual({ kind: 'scale', source: 'truck', seq: 7, value: 5620, at: 1, takeId: 3 });
  });
  it('来源に取り方が出る（直前・揺れ）・普通は mode 無し', () => {
    const row = { ...blank(), grossWeight: '5620', scaleMarks: { gross: { ...truck(7, 5620), at: 5, mode: 'UNSTABLE' as const } } };
    expect(scaleSourceOf(row, 'gross')).toEqual({ kind: 'scale', at: 5, mode: 'UNSTABLE' });
    expect(scaleSourceOf({ ...blank(), grossWeight: '5620', scaleMarks: { gross: truck(7, 5620) } }, 'gross')).toEqual({ kind: 'scale', at: null });
  });
});

describe('第 1 条: 直前の値は受け取ってから 60 秒で画面からも消える', () => {
  const left = { value: 5627, seq: 7, agoMs: 4_000, remainMs: 56_000 };
  it('経った分だけ秒数を進め、残りが尽きたら消す', () => {
    const o = one({ value: 0, justLeft: left });
    expect(truckRecentNow(o, 1_000, 11_000)?.justLeft).toEqual({ ...left, agoMs: 14_000, remainMs: 46_000 });
    expect(truckRecentNow(o, 1_000, 57_000)?.justLeft).toBeNull();
  });
  it('受け取った時刻が無い・直前が無いならそのまま', () => {
    const o = one({ value: 0, justLeft: left });
    expect(truckRecentNow(o, null, 99_000)).toBe(o);
    const plain = one();
    expect(truckRecentNow(plain, 1, 99_000)).toBe(plain);
  });
});

describe('変異で見つけた抜け（2026-11-18）', () => {
  const t = { row: 0, col: 1, field: 'gross' as const };
  it('空の格に 0 kg の印が残っていても「秤から入った」と見なさない', () => {
    expect(scaleMarkValid({ grossWeight: '', emptyWeight: '', scaleMarks: { gross: truck(1, 0) } }, 'gross')).toBe(false);
  });
  it('焦点の行がもう無い（行を消した後）なら、焦点ではなく計算した格へ', () => {
    expect(truckTarget([blank()], false, { row: 5, col: 1 })).toEqual({ row: 0, col: 1, field: 'gross' });
  });
  it('使えない行（usable=false）は皮重待ちでも飛ばす', () => {
    const waiting = { ...blank(), grossWeight: '5620', scaleMarks: { gross: truck() } };
    expect(truckTarget([waiting, waiting], false, null, (row) => row !== 0)).toEqual({ row: 1, col: 2, field: 'tare' });
  });
  it('最初の格は総重量も皮重も空の行だけ（皮重だけ打った行へ総重量を入れない）', () => {
    expect(truckTarget([{ grossWeight: '', emptyWeight: '2380' }, blank()], false, null)).toEqual({ row: 1, col: 1, field: 'gross' });
  });
  it('皮重（⇧F8）は総重量のある行が先・両方空の行は後', () => {
    expect(truckTargetFor('tare', [blank(), { grossWeight: '5620', emptyWeight: '' }], null)).toEqual({ row: 1, col: 2, field: 'tare' });
  });
  it('直前の値が 0 kg なら直前の帯を出さない', () => {
    expect(truckBand(one({ value: 0, justLeft: { value: 0, seq: 7, agoMs: 1_000, remainMs: 59_000 } }), t, false, true).kind).toBe('zero');
  });
  it('揺れの最頻値が 0 kg なら揺れの帯ではなく「動いている」', () => {
    expect(truckBand(one({ value: 300, stable: false, swing: { min: 0, max: 600, mode: 0 } }), t, false, true).kind).toBe('moving');
  });
  it('上の行の数が数字でなければ「上と同じ」を出さない', () => {
    const rows = [{ grossWeight: '5620', emptyWeight: 'abc' }, blank()];
    expect(scaleCopyLine(rows, { row: 1, col: 1, field: 'gross' }, false)).toBeNull();
  });
  it('takeId が 0 なら印に takeId を付けない', () => {
    expect(truckMark('truck', 7, 5620, 1, 0)).toEqual({ kind: 'scale', source: 'truck', seq: 7, value: 5620, at: 1 });
  });
  it('scalePillLayout の境目: ちょうど入る幅は胶囊・点、左余白 0 も効く、胶囊の最小幅 20px は守る', () => {
    expect(scalePillLayout(28 + 50 + 8 + 4 + 20, 50)).toEqual({ mode: 'pill', right: 28 + 50 + 4 });
    expect(scalePillLayout(28 + 50 + 8 + 3 + 6, 50)).toEqual({ mode: 'dot', right: 28 + 50 + 3 });
    expect(scalePillLayout(28 + 50 + 0 + 24, 50, 20, { padLeft: 0 }).mode).toBe('pill');
    expect(scalePillLayout(28 + 50 + 8 + 20, 50, 10).mode).toBe('dot');
  });
});

describe('② 小秤の単か（大王 2026-12-05 D 稿 7BtAJkyZ「全按草稿做」）', () => {
  const hand = (grossWeight: string, emptyWeight = ''): TruckRow => ({ grossWeight, emptyWeight });
  it('最後に重さのある行が手打ちで 700kg 未満なら、その行の番号が鍵', () => {
    expect(truckSmallSlipKey([hand('12.5'), blank()], false)).toBe('0');
    expect(truckSmallSlipKey([hand('12.5'), hand('230', '20'), blank()], false)).toBe('1');
    expect(truckSmallSlipKey([hand(String(TRUCK_MIN_KG - 1))], false)).toBe('0');
    // 皮重だけ打った行も重さのある行
    expect(truckSmallSlipKey([hand('', '30')], false)).toBe('0');
  });
  it('前の行が大秤の車でも、最後の行が小さい手打ちなら小秤の単（終わった車の後に小物）', () => {
    const done: TruckRow = { grossWeight: '5620', emptyWeight: '4400', scaleMarks: { gross: truck(1, 5620), tare: truck(2, 4400) } };
    expect(truckSmallSlipKey([done, hand('12.5')], false)).toBe('1');
  });
  it('700kg 以上・秤や複写の印がある・数でない行が最後なら小秤の単ではない', () => {
    expect(truckSmallSlipKey([hand('12.5'), hand(String(TRUCK_MIN_KG))], false)).toBeNull();
    expect(truckSmallSlipKey([hand('12.5', String(TRUCK_MIN_KG))], false)).toBeNull();
    // 皮重まで入った（2 回目を待っていない）行で、印だけを見る
    expect(truckSmallSlipKey([{ grossWeight: '650', emptyWeight: '30', scaleMarks: { gross: truck(1, 650) } }], false)).toBeNull();
    expect(truckSmallSlipKey([{ grossWeight: '650', emptyWeight: '30', scaleMarks: { gross: { kind: 'copy', value: 650 } } }], false)).toBeNull();
    // 印の値を手で直した（印が嘘になった）行は手打ち
    expect(truckSmallSlipKey([{ grossWeight: '640', emptyWeight: '30', scaleMarks: { gross: truck(1, 650) } }], false)).toBe('0');
    expect(truckSmallSlipKey([hand('abc')], false)).toBeNull();
  });
  it('2 回目を待つ行が在れば小秤の単ではない（車の皮重がまだ・販売は総重量がまだ）', () => {
    const waiting: TruckRow = { grossWeight: '5620', emptyWeight: '', scaleMarks: { gross: truck(1, 5620) } };
    expect(truckSmallSlipKey([waiting, hand('12.5')], false)).toBeNull();
    const saleWaiting: TruckRow = { grossWeight: '', emptyWeight: '4400', scaleMarks: { tare: truck(1, 4400) } };
    expect(truckSmallSlipKey([saleWaiting, hand('12.5')], true)).toBeNull();
    // 買取の皮重待ちの形でも、販売なら待ちではない（販売は皮重が先）
    expect(truckSmallSlipKey([waiting, hand('12.5')], true)).toBe('1');
  });
  it('重さのある行が無い・行が無いなら null', () => {
    expect(truckSmallSlipKey([blank(), blank()], false)).toBeNull();
    expect(truckSmallSlipKey(undefined, false)).toBeNull();
  });
  it('呼び戻しを解くのは、小さい行をもう 1 行打った（鍵が後ろへ進んだ）時だけ', () => {
    expect(truckSmallKeyResets(null, '0')).toBe(true);
    expect(truckSmallKeyResets('0', '1')).toBe(true);
    expect(truckSmallKeyResets('1', '1')).toBe(false);
    expect(truckSmallKeyResets('1', '0')).toBe(false);
    expect(truckSmallKeyResets('1', null)).toBe(false);
    expect(truckSmallKeyResets(null, null)).toBe(false);
  });
});

describe('PC の層の帯（scaleTruckQuiet が出す）は今までの押し方を通らない', () => {
  const t = { row: 1, col: 1, field: 'gross' as const };
  it('truckPressAction へ来ても何もしない', () => {
    for (const kind of ['light', 'waitTruck', 'other', 'otherHint', 'impossible', 'again'] as const) {
      expect(truckPressAction({ kind }, t, false)).toEqual({ do: 'none' });
    }
  });
  it('札: 車待ちは予約と同じく付ける・軽い値・別のタブの車・ありえない値は付けない', () => {
    expect(truckCardShows({ band: 'waitTruck', target: t, focus: null, hasCopy: false })).toBe(true);
    for (const band of ['light', 'other', 'otherHint', 'impossible', 'again'] as const) {
      expect(truckCardShows({ band, target: t, focus: null, hasCopy: false })).toBe(false);
    }
  });
});
