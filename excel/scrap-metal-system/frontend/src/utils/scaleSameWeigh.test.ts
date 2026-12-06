import { describe, expect, it } from 'vitest';
import type { ScaleOne } from '../api/scale';
import {
  scaleCopyLine, scaleCopyShown, truckBand, truckCardShows, truckLastTaken, truckLastTakenLive, truckPressAction, truckTarget, type TruckRow,
} from './scaleTruckEntry';

/**
 * 裁定 313（大王 11-23 問答卡・D 稿 4Uo4Cz9PVHSiJgK4tPg6Xj）: 称完了就别再催 F8。
 * ① この単で最後に大秤から入れた値と ±20kg 以内の安定値（直前の安定値を含む）は「同じ計量」—— 格に預填しない・F8 の札を付けない・灰
 * ② 「上の皮重と同じ」は行き先の行が使われた時だけ（品名あり／光標がその行／>20kg の新しい読み値）。Ctrl+Shift+D は常に効く
 * ③ 押せば（F8・F9・⇧F9・札）今までどおり入る
 */
const blank = (productName = ''): TruckRow & { productName: string } => ({ grossWeight: '', emptyWeight: '', productName });
const mark = (seq: number, value: number) => ({ kind: 'scale' as const, source: 'truck' as const, seq, value });
const copyMark = (value: number) => ({ kind: 'copy' as const, value });
const one = (over: Partial<ScaleOne> = {}): ScaleOne => ({
  enabled: true, connected: true, value: 4390, stable: true, seq: 9, taken: false, ageMs: 100, step: 10, ...over,
});
const left = (value: number, seq = 8) => ({ value, seq, agoMs: 14_000, remainMs: 46_000 });

/** 1 行目: 総重量 5,630・皮重 4,400 とも大秤から（場景 A・B の①後） */
const weighedOnce = (): (TruckRow & { productName: string })[] => [
  { grossWeight: '5630', emptyWeight: '4400', productName: '鉄くず', scaleMarks: { gross: mark(1, 5630), tare: mark(2, 4400) } },
  blank(),
  blank(),
];

describe('裁定 313 ① この単で最後に大秤から入れた値', () => {
  it('一番新しい（seq が大きい）大秤の印。複写・手で直した印は数えない', () => {
    expect(truckLastTaken(weighedOnce())).toEqual({ row: 0, col: 2, field: 'tare', value: 4400 });
    const rows = weighedOnce();
    rows[1] = { ...blank('アルミ'), grossWeight: '4400', scaleMarks: { gross: copyMark(4400) } };
    expect(truckLastTaken(rows)).toEqual({ row: 0, col: 2, field: 'tare', value: 4400 });
    const edited = weighedOnce();
    edited[0] = { ...edited[0], emptyWeight: '4300' }; // 手で直した → 印は嘘 → 前の総重量へ
    expect(truckLastTaken(edited)).toEqual({ row: 0, col: 1, field: 'gross', value: 5630 });
  });
  it('取り入れの順で選ぶ（seq ではない）: 総重量は実時・皮重は履歴から（seq が負）→ 後に入れた皮重', () => {
    const rows = [
      { grossWeight: '5630', emptyWeight: '4400', productName: '鉄くず', scaleMarks: {
        gross: { ...mark(9, 5630), at: 1_000, takeId: 70 },
        tare: { ...mark(-123, 4400), takeId: 71 }, // 履歴から（at を持たない）
      } },
      blank(),
    ];
    expect(truckLastTaken(rows)).toEqual({ row: 0, col: 2, field: 'tare', value: 4400 });
    const target = truckTarget(rows, false, null);
    expect(truckBand(one({ value: 4390 }), target, false, true, truckLastTaken(rows)).kind).toBe('sameWeigh');
    expect(truckBand(one({ value: 5620 }), target, false, true, truckLastTaken(rows)).kind).toBe('ready'); // 前の総重量に近いだけでは静かにしない
  });
  it('履歴から続けて 2 つ: 記録の番号が大きい（後に入れた）方。reading.id の大小ではない', () => {
    const rows = [{ grossWeight: '5630', emptyWeight: '4400', productName: '鉄くず', scaleMarks: {
      gross: { ...mark(-500, 5630), takeId: 80 },
      tare: { ...mark(-900, 4400), takeId: 81 },
    } }];
    expect(truckLastTaken(rows)).toEqual({ row: 0, col: 2, field: 'tare', value: 4400 });
  });
  it('開き直した伝票（seq は同じ最小値・takeId あり）も記録の番号で選ぶ', () => {
    const rows = [{ grossWeight: '5630', emptyWeight: '4400', productName: '鉄くず', scaleMarks: {
      gross: { ...mark(Number.MIN_SAFE_INTEGER, 5630), takeId: 12 },
      tare: { ...mark(Number.MIN_SAFE_INTEGER, 4400), takeId: 13 },
    } }];
    expect(truckLastTaken(rows)).toEqual({ row: 0, col: 2, field: 'tare', value: 4400 });
  });
  it('新しい単（秤から何も入れていない）は null', () => {
    expect(truckLastTaken([blank(), blank()])).toBeNull();
    expect(truckLastTaken([{ ...blank(), grossWeight: '5630' }])).toBeNull(); // 手打ちだけ
  });
});

describe('裁定 313 場景 A: 1 回で終わり（4,400 を取った後に 4,390）', () => {
  const rows = weighedOnce();
  const target = truckTarget(rows, false, null);
  const last = truckLastTaken(rows);

  it('直前の安定値 4,390 → 同じ計量（灰）。札・預填は出ない', () => {
    const band = truckBand(one({ value: 0, justLeft: left(4390) }), target, false, true, last);
    expect(band.kind).toBe('sameWeigh');
    expect(band.text).toBe('4,390');
    expect(band.same).toEqual({ row: 0, col: 2, field: 'tare' });
  });
  it('秤の上でまた安定した 4,390 も同じ計量', () => {
    expect(truckBand(one({ value: 4390 }), target, false, true, last).kind).toBe('sameWeigh');
  });
  it('複写の条は出さない（品名なし・光標なし・新しい読み値なし）', () => {
    const band = truckBand(one({ value: 0, justLeft: left(4390) }), target, false, true, last);
    const line = scaleCopyLine(rows, target, false);
    expect(line).not.toBeNull(); // Ctrl+Shift+D はこの線で写す
    expect(scaleCopyShown({ line, targetName: rows[1].productName, focus: null, band: band.kind })).toBe(false);
    expect(truckCardShows({ band: band.kind, target, focus: null, hasCopy: false })).toBe(false);
  });
});

describe('裁定 313 「同じ計量」の幅は 20kg（RESERVE_ZERO_BAND_KG と同じ口径）', () => {
  const rows = weighedOnce();
  const target = truckTarget(rows, false, null);
  const last = truckLastTaken(rows);
  it('差 20kg は同じ計量・差 21kg は今までどおり催す', () => {
    expect(truckBand(one({ value: 4380, step: 1 }), target, false, true, last).kind).toBe('sameWeigh');
    expect(truckBand(one({ value: 4420, step: 1 }), target, false, true, last).kind).toBe('sameWeigh');
    expect(truckBand(one({ value: 4379, step: 1 }), target, false, true, last).kind).toBe('ready');
    expect(truckBand(one({ value: 4421, step: 1 }), target, false, true, last).kind).toBe('ready');
    expect(truckBand(one({ value: 0, step: 1, justLeft: left(4379) }), target, false, true, last).kind).toBe('justLeft');
  });
  it('新しい単（比べる値が無い）は今までどおり催す', () => {
    const fresh = [blank(), blank()];
    const t = truckTarget(fresh, false, null);
    expect(truckBand(one({ value: 4390 }), t, false, true, truckLastTaken(fresh)).kind).toBe('ready');
    expect(truckBand(one({ value: 0, justLeft: left(4390) }), t, false, true, null).kind).toBe('justLeft');
  });
  it('第 5 引数を渡さない（外場）は今までと同じ', () => {
    expect(truckBand(one({ value: 4390 }), target, false, true).kind).toBe('ready');
    expect(truckBand(one({ value: 4390 }), target, false).kind).toBe('ready');
  });
  it('取込済・揺れ・予約・未接続は「同じ計量」に変えない', () => {
    expect(truckBand(one({ value: 4400, taken: true }), target, false, true, last).kind).toBe('taken');
    expect(truckBand(one({ value: 4390, stable: false }), target, false, true, last).kind).toBe('moving');
    expect(truckBand(one({ value: 4390, stable: false }), target, true, true, last).kind).toBe('reserved');
    expect(truckBand(one({ connected: false }), target, false, true, last).kind).toBe('offline');
  });
});

describe('裁定 313 場景 C: 自分で押せば入る（催さないだけ・止めない）', () => {
  const rows = weighedOnce();
  const target = truckTarget(rows, false, null);
  const last = truckLastTaken(rows);
  it('直前の値の同じ計量 → 取る（直前の値として送る）', () => {
    const band = truckBand(one({ value: 0, justLeft: left(4390, 8) }), target, false, true, last);
    expect(truckPressAction(band, target)).toEqual({ do: 'take', recent: { mode: 'JUST_LEFT', seq: 8, value: 4390, text: '4,390', agoMs: 14_000 } });
  });
  it('秤の上の同じ計量 → 取る', () => {
    expect(truckPressAction(truckBand(one({ value: 4390 }), target, false, true, last), target)).toEqual({ do: 'take' });
  });
  it('入れる行が無ければ言う', () => {
    expect(truckPressAction(truckBand(one({ value: 4390 }), null, false, true, last), null)).toEqual({ do: 'say', key: 'scale.err.noRow' });
  });
  it('光標を 2 行目へ置いたら複写の条は出る（光標は本人の動作）', () => {
    const focus = { row: 1, col: 1 };
    const t = truckTarget(rows, false, focus);
    const band = truckBand(one({ value: 0, justLeft: left(4390) }), t, false, true, last);
    expect(band.kind).toBe('sameWeigh');
    expect(scaleCopyShown({ line: scaleCopyLine(rows, t, false), targetName: '', focus, band: band.kind })).toBe(true);
  });
});

describe('裁定 313 場景 B: 3 回に分けて降ろす（鉄くず → アルミ → 空車）', () => {
  it('① 鉄を降ろして 4,400: 5,630 と差 1,230 → 今までどおり催す', () => {
    const rows: (TruckRow & { productName: string })[] = [
      { ...blank('鉄くず'), grossWeight: '5630', scaleMarks: { gross: mark(1, 5630) } }, blank(),
    ];
    const target = truckTarget(rows, false, null);
    expect(target).toEqual({ row: 0, col: 2, field: 'tare' });
    expect(truckBand(one({ value: 4400 }), target, false, true, truckLastTaken(rows)).kind).toBe('ready');
  });
  it('② 2 行目に「アルミ」を選んだ: 4,390 は同じ計量（預填しない）・複写の条は出る', () => {
    const rows = weighedOnce();
    rows[1] = blank('アルミ');
    const target = truckTarget(rows, false, null);
    const band = truckBand(one({ value: 0, justLeft: left(4390) }), target, false, true, truckLastTaken(rows));
    expect(band.kind).toBe('sameWeigh');
    const line = scaleCopyLine(rows, target, false);
    expect(line).toMatchObject({ row: 1, field: 'gross', value: 4400 });
    const shown = scaleCopyShown({ line, targetName: rows[1].productName, focus: null, band: band.kind });
    expect(shown).toBe(true);
    expect(truckCardShows({ band: band.kind, target, focus: null, hasCopy: shown })).toBe(true);
  });
  it('② 秤が 0 に戻った後（直前の値が消えた）: 条は出してよいが、札は今までどおり光標が来るまで付けない（暇な時に行を隠さない）', () => {
    const rows = weighedOnce();
    rows[1] = blank('アルミ');
    const target = truckTarget(rows, false, null);
    const band = truckBand(one({ value: 0 }), target, false, true, truckLastTaken(rows));
    expect(band.kind).toBe('zero');
    const shown = scaleCopyShown({ line: scaleCopyLine(rows, target, false), targetName: 'アルミ', focus: null, band: band.kind });
    expect(shown).toBe(true);
    expect(truckCardShows({ band: band.kind, target, focus: null, hasCopy: shown })).toBe(false);
    expect(truckCardShows({ band: band.kind, target, focus: { row: 1, col: 1 }, hasCopy: shown })).toBe(true);
  });
  it('③ 複写した後に 3,800: 4,400 と差 600 → 今までどおり催す（複写は「大秤から入れた」に数えない）', () => {
    const rows = weighedOnce();
    rows[1] = { ...blank('アルミ'), grossWeight: '4400', scaleMarks: { gross: copyMark(4400) } };
    const target = truckTarget(rows, false, null);
    expect(target).toEqual({ row: 1, col: 2, field: 'tare' });
    expect(truckBand(one({ value: 3800 }), target, false, true, truckLastTaken(rows)).kind).toBe('ready');
  });
  it('④ 3,800 を取って車が降りた: 3,790 は同じ計量・3 行目の複写の条は出ない', () => {
    const rows = weighedOnce();
    rows[1] = { ...blank('アルミ'), grossWeight: '4400', emptyWeight: '3800', scaleMarks: { gross: copyMark(4400), tare: mark(3, 3800) } };
    const target = truckTarget(rows, false, null);
    expect(target).toEqual({ row: 2, col: 1, field: 'gross' });
    const band = truckBand(one({ value: 0, justLeft: left(3790) }), target, false, true, truckLastTaken(rows));
    expect(band.kind).toBe('sameWeigh');
    expect(band.same).toEqual({ row: 1, col: 2, field: 'tare' });
    expect(scaleCopyShown({ line: scaleCopyLine(rows, target, false), targetName: '', focus: null, band: band.kind })).toBe(false);
  });
  it('2 行目の品名より先に 3,800 が来た（新しい読み値）→ 複写の条は今までどおり出る', () => {
    const rows = weighedOnce();
    const target = truckTarget(rows, false, null);
    const band = truckBand(one({ value: 3800 }), target, false, true, truckLastTaken(rows));
    expect(band.kind).toBe('ready');
    expect(scaleCopyShown({ line: scaleCopyLine(rows, target, false), targetName: '', focus: null, band: band.kind })).toBe(true);
  });
});

describe('裁定 313 販売は対称（皮重が先・総重量が後）', () => {
  const rows: (TruckRow & { productName: string })[] = [
    { ...blank('鉄くず'), emptyWeight: '14040', grossWeight: '20000', scaleMarks: { tare: mark(1, 14040), gross: mark(2, 20000) } },
    blank(),
  ];
  const target = truckTarget(rows, true, null);
  const last = truckLastTaken(rows);
  it('総重量を取った後の 19,990 は同じ計量・複写の条も出ない', () => {
    expect(last).toEqual({ row: 0, col: 1, field: 'gross', value: 20000 });
    const band = truckBand(one({ value: 0, justLeft: left(19990) }), target, false, true, last);
    expect(band.kind).toBe('sameWeigh');
    expect(band.same).toEqual({ row: 0, col: 1, field: 'gross' });
    const line = scaleCopyLine(rows, target, true);
    expect(line).toMatchObject({ row: 1, field: 'tare', value: 20000 });
    expect(scaleCopyShown({ line, targetName: '', focus: null, band: band.kind })).toBe(false);
  });
  it('差 >20kg の新しい読み値は今までどおり', () => {
    expect(truckBand(one({ value: 14100 }), target, false, true, last).kind).toBe('ready');
  });
});

describe('裁定 313 複写の条の判断（scaleCopyShown）', () => {
  const line = { row: 1, col: 1, field: 'gross' as const, value: 4400, labelField: 'tare' as const };
  it('写す物が無ければ出さない', () => {
    expect(scaleCopyShown({ line: null, targetName: 'アルミ', focus: null, band: 'ready' })).toBe(false);
  });
  it('新しい読み値（安定・揺れ・予約・直前・揺れの値）なら出す', () => {
    for (const band of ['ready', 'moving', 'reserved', 'justLeft', 'swing'] as const) {
      expect(scaleCopyShown({ line, targetName: '', focus: null, band })).toBe(true);
    }
  });
  it('同じ計量・空の秤・取込済・未接続は、品名か光標が無ければ出さない', () => {
    for (const band of ['sameWeigh', 'zero', 'taken', 'offline', 'noRow'] as const) {
      expect(scaleCopyShown({ line, targetName: '', focus: null, band })).toBe(false);
      expect(scaleCopyShown({ line, targetName: '  ', focus: { row: 0, col: 1 }, band })).toBe(false);
      expect(scaleCopyShown({ line, targetName: 'アルミ', focus: null, band })).toBe(true);
      expect(scaleCopyShown({ line, targetName: '', focus: { row: 1, col: 0 }, band })).toBe(true);
    }
  });
});

describe('秤が 0 へ戻ったら「最後に入れた値」を忘れる（D 稿 7BtAJkyZ・次に来た車は別の計量）', () => {
  const at = (seq: number, value: number, when: number) => ({ ...mark(seq, value), at: when });
  const rows = (): TruckRow[] => [{ grossWeight: '5630', emptyWeight: '4400', scaleMarks: { gross: at(1, 5630, 100), tare: at(2, 4400, 200) } }, blank()];
  const target = { row: 1, col: 1, field: 'gross' as const };
  it('入れた時刻を持つ（この画面で取った間だけ）', () => {
    expect(truckLastTaken(rows())).toEqual({ row: 0, col: 2, field: 'tare', value: 4400, at: 200 });
  });
  it('今の車が載った後に入れた値だけ比べる。載る前の値は忘れる', () => {
    const last = truckLastTaken(rows());
    expect(truckLastTakenLive(last, 150)).toEqual(last);
    expect(truckLastTakenLive(last, 200)).toEqual(last);
    expect(truckLastTakenLive(last, 201)).toBeNull();
  });
  it('入れた時刻・載った時刻のどちらかが分からなければ今までどおり比べる', () => {
    const last = truckLastTaken(rows());
    expect(truckLastTakenLive(last, null)).toEqual(last);
    expect(truckLastTakenLive(truckLastTaken(weighedOnce()), 999)).toEqual(truckLastTaken(weighedOnce()));
    expect(truckLastTakenLive(null, 1)).toBeNull();
  });
  it('🔴 次の車（同じ重さ ±20kg）は同じ計量にしない・降りた直前の値は今までどおり比べる', () => {
    const last = truckLastTaken(rows());
    // 4,400 を入れた後に秤が 0 へ戻り、4,390 の別の車が載った
    expect(truckBand(one({ value: 4390 }), target, false, true, last, truckLastTakenLive(last, 300)).kind).toBe('ready');
    // 0 へ戻る前（同じ車の揺れ戻り）は同じ計量
    expect(truckBand(one({ value: 4390 }), target, false, true, last, truckLastTakenLive(last, 150)).kind).toBe('sameWeigh');
    // 降りた後の直前の値は lastTaken と比べる（今の秤ではない）
    expect(truckBand(one({ value: 0, justLeft: left(4395) }), target, false, true, last, null).kind).toBe('sameWeigh');
  });
});
