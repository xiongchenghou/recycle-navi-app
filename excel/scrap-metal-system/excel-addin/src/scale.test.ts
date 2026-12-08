import { describe, expect, it } from 'vitest';
import { band, floorToStep, NOISE_KG, pressAction, reservationStep, startScaleLoop, targetFor, type ScaleBoth, type ScaleOne } from './scale';

const one = (o: Partial<ScaleOne> = {}): ScaleOne => ({ enabled: true, connected: true, value: 4860, stable: true, seq: 7, taken: false, step: 10, ...o });

describe('大秤の方块の状態', () => {
  it('OFF は出さない・線が切れたら古い数字を出さない', () => {
    expect(band(one({ enabled: false }), false).kind).toBe('hidden');
    expect(band(one({ connected: false }), false)).toEqual({ kind: 'offline' });
    expect(band(null, false).kind).toBe('hidden');
  });
  it('🔴 雑音の門は 200 kg（大王 11-17）: 199 は「空」・200 は読み値', () => {
    expect(NOISE_KG).toBe(200);
    expect(band(one({ value: 199 }), false).kind).toBe('empty');
    expect(band(one({ value: 38, stable: false }), false).kind).toBe('empty');
    expect(band(one({ value: 200 }), false)).toEqual({ kind: 'ready', value: 200 });
  });
  it('安定は刻みで切り下げ・揺れは生の値・取った後は taken', () => {
    expect(band(one({ value: 4867 }), false)).toEqual({ kind: 'ready', value: 4860 });
    expect(band(one({ value: 4867, stable: false }), false)).toEqual({ kind: 'moving', value: 4867 });
    expect(band(one({ taken: true }), false).kind).toBe('taken');
    expect(band(one({ stable: false }), true).kind).toBe('reserved');
  });
  it('車が下りた直後: 秤が門の下へ戻った間だけ直前の安定値を出す（門の下の直前値は出さない）', () => {
    const jl = { value: 4865, seq: 6, agoMs: 3000, remainMs: 57000 };
    expect(band(one({ value: 0, justLeft: jl }), false)).toMatchObject({ kind: 'justLeft', value: 4860, recent: { seq: 6 } });
    expect(band(one({ value: 0, justLeft: { ...jl, value: 150 } }), false).kind).toBe('empty');
    expect(band(one({ value: 0, justLeft: jl }), true).kind).toBe('empty');
  });
  it('刻みが未設定なら取れない', () => {
    expect(band(one({ step: null }), false).kind).toBe('stepUnset');
    expect(floorToStep(4867.5, 0.5)).toBe(4867.5);
  });
});

describe('F8 / F9 を押したとき', () => {
  it('安定は取る・揺れは予約・空と切断は一言だけ（取らない）', () => {
    expect(pressAction(band(one(), false), true)).toEqual({ do: 'take' });
    expect(pressAction(band(one({ stable: false }), false), true)).toEqual({ do: 'reserve' });
    expect(pressAction(band(one({ value: 120 }), false), true).do).toBe('say');
    expect(pressAction(band(one({ connected: false }), false), true).do).toBe('say');
    expect(pressAction(band(one(), false), false).do).toBe('say');
  });
  it('直前の値は JUST_LEFT で取る', () => {
    const b = band(one({ value: 0, justLeft: { value: 4865, seq: 6, agoMs: 1, remainMs: 5000 } }), false);
    expect(pressAction(b, true)).toEqual({ do: 'take', justLeft: { seq: 6 } });
  });
});

describe('予約の行方', () => {
  it('止まったら入れる・空へ戻る／切れる／20 秒で取り消し', () => {
    expect(reservationStep(one({ stable: false }), 1000)).toEqual({ do: 'wait' });
    expect(reservationStep(one(), 1000)).toEqual({ do: 'fire' });
    expect(reservationStep(one({ value: 150 }), 1000).do).toBe('cancel');
    expect(reservationStep(one({ connected: false }), 1000).do).toBe('cancel');
    expect(reservationStep(one({ stable: false }), 20000).do).toBe('cancel');
  });
});

describe('入れる行（Web truckTargetFor・裁定 228）', () => {
  const rows = [{ gross: 5000, tare: 0 }, { gross: 0, tare: 0 }];
  it('光標の行の欄が空ならそこ・埋まっていれば下の空きへ', () => {
    expect(targetFor('tare', rows, { row: 0, col: 'product' })).toBe(0);
    expect(targetFor('gross', rows, { row: 0, col: 'product' })).toBe(1);
    expect(targetFor('gross', rows, { row: 0, col: 'gross' })).toBe(0);
  });
  it('光標が表の外: 総重量は最初の空き・皮重は総重量だけある行が先', () => {
    expect(targetFor('gross', rows, null)).toBe(1);
    expect(targetFor('tare', rows, null)).toBe(0);
    expect(targetFor('tare', [{ gross: 1, tare: 1 }], null)).toBeNull();
  });
});

describe('待ちの輪', () => {
  const both = (enabled: boolean, token: string): ScaleBoth => ({ token, small: one({ enabled: false }), truck: one({ enabled }) });
  it('ON の間は token で待ち続け、失敗したら null にして聞き直す', async () => {
    const seen: Array<string | null> = [];
    const calls: string[] = [];
    let n = 0;
    let stop = () => {};
    const done = new Promise<void>((resolve) => {
      stop = startScaleLoop({
        first: async () => { calls.push('first'); return both(true, 't1'); },
        wait: async (after) => {
          calls.push(`wait:${after}`);
          if (++n === 1) return both(true, 't2');
          if (n === 2) throw Object.assign(new Error('x'), { status: 502 });
          resolve();
          return both(true, 't3');
        },
      }, (b) => seen.push(b?.token ?? null), async () => {});
    });
    await done;
    stop();
    expect(calls.slice(0, 4)).toEqual(['first', 'wait:t1', 'wait:t2', 'first']);
    expect(seen.slice(0, 3)).toEqual(['t1', 't2', null]);
  });
  it('OFF なら待たずに 60 秒あけて聞き直す', async () => {
    const sleeps: number[] = [];
    let stop = () => {};
    await new Promise<void>((resolve) => {
      stop = startScaleLoop({ first: async () => both(false, 'x'), wait: async () => { throw new Error('呼ばれない'); } },
        () => {}, async (ms) => { sleeps.push(ms); if (sleeps.length === 2) resolve(); });
    });
    stop();
    expect(sleeps).toEqual([60000, 60000]);
  });
});
