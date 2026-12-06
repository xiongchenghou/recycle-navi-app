import { describe, expect, it } from 'vitest';
import type { ScaleBoth, ScaleOne } from '../api/scale';
import { RESERVE_TIMEOUT_MS, TRUCK_MIN_KG, type ScaleTarget, type TruckBand, type TruckRow } from './scaleTruckEntry';
import {
  TRUCK_SESSION_START, scaleCardSources, truckBandClick, truckBandPc, truckImpossible, truckOwnerLabel, truckOwnerOf,
  truckPressPc, truckPressValue, truckPrimeValid, truckReservationStepPc, truckSessionSee, truckSessionTake, truckSessionTakes,
  truckWaitTakeable, truckWakeWaits, type TruckPcInput, type TruckPrime, type TruckSession,
} from './scaleTruckQuiet';

/** 大王 2026-12-05 D 稿 7BtAJkyZ「全按草稿做」: 大秤が小秤の単・別のタブの単を乱さない（PC の開単頁の帯だけ） */

const one = (over: Partial<ScaleOne> = {}): ScaleOne => ({
  enabled: true, connected: true, value: 5620, stable: true, seq: 9, taken: false, ageMs: 100, step: 10, ...over,
});
const blank = (): TruckRow => ({ grossWeight: '', emptyWeight: '' });
const gross: ScaleTarget = { row: 0, col: 1, field: 'gross' };
const tare: ScaleTarget = { row: 0, col: 2, field: 'tare' };
const truckMark = (seq: number, value: number) => ({ kind: 'scale' as const, source: 'truck' as const, seq, value });

const pc = (over: Partial<TruckPcInput> = {}): TruckBand => truckBandPc({
  one: one(), target: gross, rows: [blank()], reserved: false, wait: null, now: 1_000_000,
  lastTaken: null, liveLastTaken: null, owner: null, prime: null, epoch: 1, ...over,
});

describe('③ 1 台の車（秤が 0 付近から上がって、戻って、また上がるまで）', () => {
  it('0 付近を見てから上がると次の車（番号 +1・持ち主を忘れる・載った時刻）', () => {
    let s: TruckSession = { ...TRUCK_SESSION_START, owner: { tabId: 'a', seq: 3 }, epoch: 4 };
    s = truckSessionSee(s, one({ value: 20 }), 10);
    expect(s).toEqual({ owner: { tabId: 'a', seq: 3 }, epoch: 4, zeroSeen: true, arrivedAt: null });
    s = truckSessionSee(s, one({ value: 21 }), 50);
    expect(s).toEqual({ owner: null, epoch: 5, zeroSeen: false, arrivedAt: 50 });
  });
  it('0 付近を見ていなければ、値が変わっても同じ車（開いた時に既に載っていた車も）', () => {
    const s: TruckSession = { ...TRUCK_SESSION_START, owner: { tabId: 'a', seq: 3 }, epoch: 4 };
    expect(truckSessionSee(s, one({ value: 4390 }), 10)).toBe(s);
    expect(truckSessionSee(s, one({ value: 14040 }), 10)).toBe(s);
  });
  it('線が切れた・開関 OFF・値が無い間は何も変えない（線が切れただけで別の車にしない）', () => {
    const s: TruckSession = { ...TRUCK_SESSION_START, zeroSeen: true, epoch: 2 };
    expect(truckSessionSee(s, one({ connected: false, value: 5000 }), 10)).toBe(s);
    expect(truckSessionSee(s, one({ enabled: false, value: 5000 }), 10)).toBe(s);
    expect(truckSessionSee(s, one({ value: null }), 10)).toBe(s);
    expect(truckSessionSee(s, null, 10)).toBe(s);
  });
  it('0 付近が続いても同じ物を返す（購読のたびに作り直さない）', () => {
    const s: TruckSession = { ...TRUCK_SESSION_START, zeroSeen: true };
    expect(truckSessionSee(s, one({ value: 0 }), 10)).toBe(s);
  });
  it('取ったタブを覚える。同じタブ・同じ読数なら同じ物', () => {
    const s = truckSessionTake(TRUCK_SESSION_START, 'tab-1', 9);
    expect(s.owner).toEqual({ tabId: 'tab-1', seq: 9 });
    expect(truckSessionTake(s, 'tab-1', 9)).toBe(s);
    expect(truckSessionTake(s, 'tab-2', 9).owner).toEqual({ tabId: 'tab-2', seq: 9 });
  });
  it('持ち主になるのは、車が秤に居る間に 700kg 以上を入れた時だけ', () => {
    expect(truckSessionTakes({ liveValue: 3560, cellValue: 3560 })).toBe(true);
    expect(truckSessionTakes({ liveValue: 3560, cellValue: TRUCK_MIN_KG })).toBe(true);
    expect(truckSessionTakes({ liveValue: 3560, cellValue: TRUCK_MIN_KG - 10 })).toBe(false);
    // 降りた後の直前の値は持ち主にしない（次の車がもう来るかもしれない）
    expect(truckSessionTakes({ recent: { mode: 'JUST_LEFT', seq: 3, value: 3560, text: '3,560', agoMs: 5 }, liveValue: 0, cellValue: 3560 })).toBe(false);
    // 直前の値を入れた時に次の車がもう載り始めていても、持ち主にしない（その車は別の車）
    expect(truckSessionTakes({ recent: { mode: 'JUST_LEFT', seq: 3, value: 3560, text: '3,560', agoMs: 5 }, liveValue: 2800, cellValue: 3560 })).toBe(false);
    expect(truckSessionTakes({ liveValue: 20, cellValue: 3560 })).toBe(false);
    expect(truckSessionTakes({ liveValue: null, cellValue: 3560 })).toBe(false);
    expect(truckSessionTakes({ liveValue: 3560, cellValue: null })).toBe(false);
  });
});

describe('③ この車を入れた別のタブ', () => {
  const tabs: Record<string, { plateNo: string; customerName: string; items: TruckRow[] }> = {
    a: { plateNo: '304', customerName: '', items: [{ ...blank(), grossWeight: '3560', scaleMarks: { gross: truckMark(9, 3560) } }] },
    b: { plateNo: '', customerName: '', items: [{ ...blank(), grossWeight: '3500', scaleMarks: { gross: truckMark(9, 3560) } }] },
  };
  const get = (id: string) => tabs[id];
  it('別のタブがその読数の印を持っていれば、そのタブ', () => {
    expect(truckOwnerOf({ tabId: 'a', seq: 9 }, 'me', get)).toMatchObject({ tabId: 'a', plateNo: '304' });
  });
  it('自分のタブ・持ち主なし・もう無いタブ・値を消した／直した（印が外れた）は null', () => {
    expect(truckOwnerOf({ tabId: 'a', seq: 9 }, 'a', get)).toBeNull();
    expect(truckOwnerOf(null, 'me', get)).toBeNull();
    expect(truckOwnerOf({ tabId: 'gone', seq: 9 }, 'me', get)).toBeNull();
    expect(truckOwnerOf({ tabId: 'b', seq: 9 }, 'me', get)).toBeNull();
    expect(truckOwnerOf({ tabId: 'a', seq: 10 }, 'me', get)).toBeNull();
  });
  it('タブの名前は短く: 車号 → お客さまの名前 → 「新規」', () => {
    expect(truckOwnerLabel({ plateNo: ' 304 ', customerName: '山田' }, '新規')).toBe('304');
    expect(truckOwnerLabel({ plateNo: '  ', customerName: '山田' }, '新規')).toBe('山田');
    expect(truckOwnerLabel({ plateNo: null, customerName: null }, '新規')).toBe('新規');
    // 長い名前は上限（全角 5 字・半角 10 字）で切る —— 帯の一言の「もう一度押すと入れます」を切らせない
    expect(truckOwnerLabel({ plateNo: null, customerName: '株式会社山田金属工業' }, '新規')).toBe('株式会社山…');
    expect(truckOwnerLabel({ plateNo: null, customerName: 'Yamada Metal Works' }, '新規')).toBe('Yamada Met…');
    expect(truckOwnerLabel({ plateNo: null, customerName: '株式会社山' }, '新規')).toBe('株式会社山');
    expect(truckOwnerLabel({ plateNo: null, customerName: null }, '新規伝票')).toBe('新規伝票');
    expect(truckOwnerLabel({ plateNo: null, customerName: null }, 'New slip')).toBe('New slip');
    expect(truckOwnerLabel({ plateNo: '9999', customerName: null }, '新規')).toBe('9999');
  });
});

describe('③④ 2 回目の印', () => {
  const prime: TruckPrime = { kind: 'other', row: 0, field: 'gross', epoch: 3, ownerTab: 'a' };
  it('同じ車・同じ格・同じタブの間だけ効く', () => {
    expect(truckPrimeValid(prime, 'other', gross, 3, 'a')).toBe(true);
    expect(truckPrimeValid(prime, 'other', gross, 4, 'a')).toBe(false);
    expect(truckPrimeValid(prime, 'other', tare, 3, 'a')).toBe(false);
    expect(truckPrimeValid(prime, 'other', { ...gross, row: 1 }, 3, 'a')).toBe(false);
    expect(truckPrimeValid(prime, 'other', gross, 3, 'b')).toBe(false);
    expect(truckPrimeValid(prime, 'impossible', gross, 3, 'a')).toBe(false);
    expect(truckPrimeValid(null, 'other', gross, 3, 'a')).toBe(false);
    expect(truckPrimeValid(prime, 'other', null, 3, 'a')).toBe(false);
  });
  it('④ はタブを見ない', () => {
    expect(truckPrimeValid({ kind: 'impossible', row: 0, field: 'tare', epoch: 3 }, 'impossible', tare, 3)).toBe(true);
  });
});

describe('押したら入る見込みの数', () => {
  it('安定は切り下げ・揺れは生の値・直前は直前の値・入らない帯は null', () => {
    expect(truckPressValue({ kind: 'ready' }, one({ value: 3567 }))).toBe(3560);
    expect(truckPressValue({ kind: 'noRow' }, one({ value: 3567 }))).toBe(3560);
    expect(truckPressValue({ kind: 'taken' }, one({ value: 3567 }))).toBe(3560);
    expect(truckPressValue({ kind: 'sameWeigh' }, one({ value: 3567 }))).toBe(3560);
    expect(truckPressValue({ kind: 'moving' }, one({ value: 3567, stable: false }))).toBe(3567);
    expect(truckPressValue({ kind: 'justLeft', recent: { mode: 'JUST_LEFT', seq: 3, value: 4405, text: '4,400', agoMs: 1 } }, one({ value: 0 }))).toBe(4400);
    expect(truckPressValue({ kind: 'zero' }, one({ value: 0 }))).toBeNull();
    expect(truckPressValue({ kind: 'ready' }, one({ step: null }))).toBeNull();
    expect(truckPressValue({ kind: 'ready' }, null)).toBeNull();
  });
});

describe('④ その格にありえない値', () => {
  it('皮重へ総重量以上・総重量へ皮重以下', () => {
    expect(truckImpossible({ ...blank(), grossWeight: '3560' }, 'tare', 3560)).toEqual({ field: 'gross', text: '3,560' });
    expect(truckImpossible({ ...blank(), grossWeight: '3560' }, 'tare', 3550)).toBeNull();
    expect(truckImpossible({ ...blank(), emptyWeight: '14040' }, 'gross', 14040)).toEqual({ field: 'tare', text: '14,040' });
    expect(truckImpossible({ ...blank(), emptyWeight: '14040' }, 'gross', 14050)).toBeNull();
  });
  it('比べる格が空・0・数でなければ比べない', () => {
    expect(truckImpossible(blank(), 'tare', 3560)).toBeNull();
    expect(truckImpossible({ ...blank(), grossWeight: '0' }, 'tare', 3560)).toBeNull();
    expect(truckImpossible({ ...blank(), grossWeight: 'abc' }, 'tare', 3560)).toBeNull();
    expect(truckImpossible(undefined, 'tare', 3560)).toBeNull();
  });
});

describe('PC の帯（D 稿の順: 未接続 → 車待ち → 予約 → 0 付近 → ① 軽い値 → 同じ計量 → ③ → ④ → 今まで）', () => {
  it('未接続・開関 OFF・単位未決定は今までどおり', () => {
    expect(pc({ one: one({ connected: false }) }).kind).toBe('offline');
    expect(pc({ one: one({ enabled: false }) }).kind).toBe('hidden');
    expect(pc({ one: one({ step: null }) }).kind).toBe('stepUnset');
    // 車待ちの最中でも未接続が先
    expect(pc({ one: one({ connected: false }), wait: { at: 0 } }).kind).toBe('offline');
  });
  it('① 車待ちは今の値と残り秒を見せる（安定なら切り下げ）', () => {
    const band = pc({ one: one({ value: 467, stable: false }), wait: { at: 1_000_000 - 4_200 } });
    expect(band).toMatchObject({ kind: 'waitTruck', text: '467', leftSec: 16 });
    expect(pc({ one: one({ value: 3567 }), wait: { at: 1_000_000 } })).toMatchObject({ kind: 'waitTruck', text: '3,560', leftSec: 20 });
    expect(pc({ one: one({ value: 0 }), wait: { at: 0 } })).toMatchObject({ kind: 'waitTruck', leftSec: 0 });
  });
  it('予約は予約のまま（揺れている 700kg 以上に押した・今までの動き）', () => {
    expect(pc({ one: one({ value: 1070, stable: false }), reserved: true }).kind).toBe('reserved');
  });
  it('① 700kg 未満は灰の「車ではありません」（揺れていても・名片へ預填しない）', () => {
    expect(pc({ one: one({ value: 650 }) })).toMatchObject({ kind: 'light', text: '650' });
    expect(pc({ one: one({ value: 460, stable: false }) })).toMatchObject({ kind: 'light', text: '460' });
    expect(pc({ one: one({ value: 690 }) }).kind).toBe('light');
    expect(pc({ one: one({ value: TRUCK_MIN_KG }) }).kind).toBe('ready');
    // 行が無くても（noRow）軽い値は軽い値
    expect(pc({ one: one({ value: 650 }), target: null }).kind).toBe('light');
  });
  it('0 付近（20kg 以下）は空の秤と同じ', () => {
    expect(pc({ one: one({ value: 20 }) }).kind).toBe('zero');
    expect(pc({ one: one({ value: 0 }) }).kind).toBe('zero');
    expect(pc({ one: one({ value: 21 }) }).kind).toBe('light');
  });
  it('降りたのが 700kg 未満（人・小物）なら直前の値を出さない', () => {
    const left = { value: 650, seq: 3, agoMs: 1000, remainMs: 50_000 };
    expect(pc({ one: one({ value: 0, justLeft: left }) }).kind).toBe('zero');
    expect(pc({ one: one({ value: 0, justLeft: { ...left, value: 3560 } }) }).kind).toBe('justLeft');
  });
  it('同じ計量（裁定 313）は ③ ④ より先', () => {
    const last = { ...gross, value: 3560 };
    const owner = { tabId: 'a', label: '304' };
    expect(pc({ one: one({ value: 3570 }), lastTaken: last, liveLastTaken: last, owner }).kind).toBe('sameWeigh');
  });
  it('③ 別のタブが入れた車は灰の「304 のタブで入れています」・印があれば otherHint', () => {
    const owner = { tabId: 'a', label: '304' };
    expect(pc({ owner })).toMatchObject({ kind: 'other', owner, base: { kind: 'ready' } });
    expect(pc({ owner, one: one({ taken: true }) })).toMatchObject({ kind: 'other', base: { kind: 'taken' } });
    const prime: TruckPrime = { kind: 'other', row: 0, field: 'gross', epoch: 1, ownerTab: 'a' };
    expect(pc({ owner, prime }).kind).toBe('otherHint');
    // 別の車（番号が違う）になったら印は効かない
    expect(pc({ owner, prime, epoch: 2 }).kind).toBe('other');
  });
  it('③ 700kg 未満は ③ にしない（軽い値が先）', () => {
    expect(pc({ owner: { tabId: 'a', label: '304' }, one: one({ value: 650 }) }).kind).toBe('light');
  });
  it('④ 皮重へ総重量以上は琥珀で理由・印があれば again', () => {
    const rows: TruckRow[] = [{ ...blank(), grossWeight: '3560' }];
    expect(pc({ target: tare, rows, one: one({ value: 3560 }) })).toMatchObject({ kind: 'impossible', bound: { field: 'gross', text: '3,560' } });
    expect(pc({ target: tare, rows, one: one({ value: 3560 }), prime: { kind: 'impossible', row: 0, field: 'tare', epoch: 1 } }).kind).toBe('again');
    expect(pc({ target: tare, rows, one: one({ value: 1400 }) }).kind).toBe('ready');
  });
  it('③ は ④ より先（どのタブで入れたかを先に言う）', () => {
    const rows: TruckRow[] = [{ ...blank(), grossWeight: '3560' }];
    expect(pc({ target: tare, rows, one: one({ value: 3560 }), owner: { tabId: 'a', label: '304' } }).kind).toBe('other');
  });
  it('何も無ければ今までの帯', () => {
    expect(pc()).toEqual({ kind: 'ready', text: '5,620' });
    expect(pc({ target: null })).toEqual({ kind: 'noRow', text: '5,620' });
  });
});

describe('押したとき（PC の帯）', () => {
  it('① 軽い値・0 は車を待つ。行が無ければ言うだけ', () => {
    expect(truckPressPc({ kind: 'light' }, gross, false, one({ value: 650 }))).toEqual({ do: 'wait' });
    expect(truckPressPc({ kind: 'zero' }, gross, false, one({ value: 0 }))).toEqual({ do: 'wait' });
    expect(truckPressPc({ kind: 'light' }, null, false, one({ value: 650 }))).toEqual({ do: 'say', key: 'scale.err.noRow' });
  });
  it('① 待っている間にもう一度押すと今の値を入れる（揺れ・0 付近・取込済は入れない）', () => {
    const band: TruckBand = { kind: 'waitTruck' };
    expect(truckPressPc(band, gross, false, one({ value: 650 }))).toEqual({ do: 'take', confirmed: true });
    expect(truckPressPc(band, gross, false, one({ value: 650, stable: false }))).toEqual({ do: 'keepWaiting' });
    expect(truckPressPc(band, gross, false, one({ value: 0 }))).toEqual({ do: 'keepWaiting' });
    expect(truckPressPc(band, gross, false, one({ value: 650, taken: true }))).toEqual({ do: 'say', key: 'scale.err.taken' });
  });
  it('③ 1 回目は案内だけ・2 回目に入れる（承知の印つき）', () => {
    const other: TruckBand = { kind: 'other', base: { kind: 'ready' } };
    expect(truckPressPc(other, gross, false, one())).toEqual({ do: 'prime', kind: 'other' });
    expect(truckPressPc({ kind: 'otherHint', base: { kind: 'ready' } }, gross, false, one())).toEqual({ do: 'take', confirmed: true });
    // 揺れている車なら 2 回目は予約（安定したら入る・止めない）
    expect(truckPressPc({ kind: 'otherHint', base: { kind: 'moving' } }, gross, false, one({ stable: false }))).toEqual({ do: 'reserve', confirmed: true });
  });
  it('③ 取込済の読み値は案内しても入らないので先に言う・行が無ければ言うだけ', () => {
    expect(truckPressPc({ kind: 'other', base: { kind: 'taken' } }, gross, false, one({ taken: true }))).toEqual({ do: 'say', key: 'scale.err.taken' });
    expect(truckPressPc({ kind: 'other', base: { kind: 'ready' } }, null, false, one())).toEqual({ do: 'say', key: 'scale.err.noRow' });
  });
  it('④ 1 回目は案内・2 回目に入れる', () => {
    expect(truckPressPc({ kind: 'impossible', base: { kind: 'ready' } }, tare, false, one())).toEqual({ do: 'prime', kind: 'impossible' });
    expect(truckPressPc({ kind: 'again', base: { kind: 'ready' } }, tare, false, one())).toEqual({ do: 'take', confirmed: true });
  });
  it('今までの帯は今までどおり', () => {
    expect(truckPressPc({ kind: 'ready' }, gross, false, one())).toEqual({ do: 'take' });
    expect(truckPressPc({ kind: 'moving' }, gross, false, one({ stable: false }))).toEqual({ do: 'reserve' });
    expect(truckPressPc({ kind: 'offline' }, gross, false, one({ connected: false }))).toEqual({ do: 'say', key: 'scale.manual.offline' });
  });
  it('待つ間に入れられる値（安定・0 付近でない・まだ誰も取っていない）', () => {
    expect(truckWaitTakeable(one({ value: 21 }))).toBe(true);
    expect(truckWaitTakeable(one({ value: 20 }))).toBe(false);
    expect(truckWaitTakeable(one({ stable: false }))).toBe(false);
    expect(truckWaitTakeable(one({ taken: true }))).toBe(false);
    expect(truckWaitTakeable(null)).toBe(false);
  });
});

describe('② 呼び戻した 1 回目（D 稿 場面 B: 総じて多くて 2 回）', () => {
  it('軽い値の時だけ、呼び戻しと同時に車を待ち始める', () => {
    expect(truckWakeWaits('light')).toBe(true);
  });
  it('空の秤・車の値・揺れは呼び戻すだけ（次の 1 回で待つ／入れる）', () => {
    for (const kind of ['zero', 'ready', 'moving', 'swing', 'justLeft', 'sameWeigh', 'other', 'impossible', 'offline'] as const) {
      expect(truckWakeWaits(kind)).toBe(false);
    }
  });
});

describe('帯そのものを押したとき', () => {
  it('③ の間は持ち主のタブへ移る（「304 へ」）', () => {
    expect(truckBandClick({ kind: 'other', owner: { tabId: 'a', label: '304' } })).toEqual({ do: 'goTab', tabId: 'a' });
  });
  it('他は押したのと同じ（2 回目の案内中も・持ち主が分からなくても）', () => {
    expect(truckBandClick({ kind: 'otherHint', owner: { tabId: 'a', label: '304' } })).toEqual({ do: 'press' });
    expect(truckBandClick({ kind: 'other' })).toEqual({ do: 'press' });
    expect(truckBandClick({ kind: 'ready' })).toEqual({ do: 'press' });
  });
});

describe('予約と車待ちの行方', () => {
  it('今までの予約: 安定した値が 700kg 未満なら車待ちに替える', () => {
    expect(truckReservationStepPc('stable', one({ value: 650 }), 1000, 'light')).toEqual({ do: 'toTruck' });
    expect(truckReservationStepPc('stable', one({ value: 1070 }), 1000, 'ready')).toEqual({ do: 'fire' });
  });
  it('今までの予約: ③④ は承知でなければ黙ってやめる・承知なら入れる', () => {
    expect(truckReservationStepPc('stable', one({ value: 3560 }), 1000, 'other')).toEqual({ do: 'end' });
    expect(truckReservationStepPc('stable', one({ value: 3560 }), 1000, 'impossible')).toEqual({ do: 'end' });
    expect(truckReservationStepPc('stable', one({ value: 3560 }), 1000, 'other', true)).toEqual({ do: 'fire' });
  });
  it('今までの予約: 揺れ・0・時間切れは今までどおり', () => {
    expect(truckReservationStepPc('stable', one({ stable: false }), 1000, 'moving')).toEqual({ do: 'wait' });
    expect(truckReservationStepPc('stable', one({ value: 0 }), 1000, 'zero')).toEqual({ do: 'cancel', key: 'scale.reserve.zero' });
    expect(truckReservationStepPc('stable', one({ stable: false }), RESERVE_TIMEOUT_MS, 'moving')).toEqual({ do: 'cancel', key: 'scale.reserve.timeout' });
  });
  it('① 車待ち: 0 へ戻っても・軽い値・揺れの間は待ち続ける', () => {
    expect(truckReservationStepPc('truck', one({ value: 0 }), 1000, 'zero')).toEqual({ do: 'wait' });
    expect(truckReservationStepPc('truck', one({ value: 650 }), 1000, 'light')).toEqual({ do: 'wait' });
    expect(truckReservationStepPc('truck', one({ value: 1070, stable: false }), 1000, 'moving')).toEqual({ do: 'wait' });
  });
  it('① 車待ち: 700kg 以上の安定値で入れる', () => {
    expect(truckReservationStepPc('truck', one({ value: TRUCK_MIN_KG }), 1000, 'ready')).toEqual({ do: 'fire' });
    expect(truckReservationStepPc('truck', one({ value: 3560 }), 1000, 'ready')).toEqual({ do: 'fire' });
  });
  it('① 車待ち: 20 秒で取消・線が切れたら取消・取込済は言う', () => {
    expect(truckReservationStepPc('truck', one({ value: 0 }), RESERVE_TIMEOUT_MS, 'zero')).toEqual({ do: 'cancel', key: 'scale.wait.timeout' });
    expect(truckReservationStepPc('truck', one({ connected: false }), 1000, 'offline')).toEqual({ do: 'cancel', key: 'scale.reserve.offline' });
    expect(truckReservationStepPc('truck', one({ value: 3560, taken: true }), 1000, 'taken')).toEqual({ do: 'cancel', key: 'scale.err.taken' });
  });
  it('① 車待ち: ③④・同じ計量は承知でなければ黙ってやめる', () => {
    for (const kind of ['other', 'impossible', 'sameWeigh'] as const) {
      expect(truckReservationStepPc('truck', one({ value: 3560 }), 1000, kind)).toEqual({ do: 'end' });
      expect(truckReservationStepPc('truck', one({ value: 3560 }), 1000, kind, true)).toEqual({ do: 'fire' });
    }
  });
});

describe('名片に並べる秤（② 退いている間も小秤は残す）', () => {
  const both = (truckOn = true, smallOn = true): ScaleBoth => ({
    token: 't', small: one({ enabled: smallOn }), truck: one({ enabled: truckOn }),
  });
  const base = { quiet: false, locked: false, truckOn: true, focusField: 'gross' as const, reserving: false, both: both() };
  it('🔴 ② 小秤の単で退いている間も、総重量の格には小秤を出す（大秤は出さない）', () => {
    expect(scaleCardSources({ ...base, quiet: true })).toEqual(['small']);
  });
  it('退いている間・皮重の格は小秤が入れられないので何も無い', () => {
    expect(scaleCardSources({ ...base, quiet: true, focusField: 'tare' })).toEqual([]);
  });
  it('鎖定した単は何も出さない', () => {
    expect(scaleCardSources({ ...base, quiet: true, locked: true })).toEqual([]);
  });
  it('大秤が OFF の店は今までどおり（退いていても同じ）', () => {
    const off = { ...base, truckOn: false, both: both(false) };
    expect(scaleCardSources(off)).toEqual(['small']);
    expect(scaleCardSources({ ...off, quiet: true })).toEqual(['small']);
  });
  it('退いていない時は今までどおり: 大秤 ON の名片は大秤の行を出さない（裁定 238）・予約中は何も出さない', () => {
    expect(scaleCardSources(base)).toEqual(['small']);
    expect(scaleCardSources({ ...base, reserving: true })).toEqual([]);
  });
  it('焦点が重量格でなければ何も無い', () => {
    expect(scaleCardSources({ ...base, focusField: null })).toEqual([]);
    expect(scaleCardSources({ ...base, quiet: true, focusField: null })).toEqual([]);
  });
});
