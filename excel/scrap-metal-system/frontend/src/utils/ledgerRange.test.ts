import { describe, it, expect } from 'vitest';
import {
  parseLedgerRange,
  ledgerRangeParams,
  canShiftLedgerRange,
  shiftLedgerRange,
  toLedgerDay,
  toLedgerMonth,
  previousLedgerRange,
  sameRangeLastYear,
  rollingWindow,
  ledgerApiArgs,
  isCurrentLedgerMonth,
} from './ledgerRange';

const TODAY = '2026-08-18';

describe('parseLedgerRange', () => {
  it('date が在れば日モード', () => {
    const r = parseLedgerRange({ date: '2026-08-03' }, TODAY);
    expect(r).toEqual({ mode: 'day', dateFrom: '2026-08-03', dateTo: '2026-08-03' });
  });

  it('date が無く ym が在れば月モード', () => {
    const r = parseLedgerRange({ ym: '2026-03' }, TODAY);
    expect(r).toEqual({ mode: 'month', year: 2026, month: 3, dateFrom: '2026-03-01', dateTo: '2026-03-31' });
  });

  it('date と ym が両方在れば date が勝つ', () => {
    const r = parseLedgerRange({ date: '2026-08-03', ym: '2026-03' }, TODAY);
    expect(r.mode).toBe('day');
  });

  it('両方無ければ当月へ既定', () => {
    const r = parseLedgerRange({}, TODAY);
    expect(r).toEqual({ mode: 'month', year: 2026, month: 8, dateFrom: '2026-08-01', dateTo: '2026-08-31' });
  });

  it('存在しない日（2026-02-30）は無効 — 月モードへ回落', () => {
    const r = parseLedgerRange({ date: '2026-02-30' }, TODAY);
    expect(r.mode).toBe('month');
    expect(r).toMatchObject({ year: 2026, month: 8 });
  });

  it('壊れた ym（月13等）は無効 — 当月へ回落', () => {
    const r = parseLedgerRange({ ym: '2026-13' }, TODAY);
    expect(r).toMatchObject({ mode: 'month', year: 2026, month: 8 });
  });

  it('うるう年の2月末日を正しく計算する', () => {
    const r = parseLedgerRange({ ym: '2024-02' }, TODAY);
    expect(r).toMatchObject({ dateFrom: '2024-02-01', dateTo: '2024-02-29' });
  });
});

describe('ledgerRangeParams', () => {
  it('日モードは date を持ち、ym は null（削除させる）', () => {
    const r = parseLedgerRange({ date: '2026-08-03' }, TODAY);
    expect(ledgerRangeParams(r)).toEqual({ date: '2026-08-03', ym: null });
  });

  it('月モードは ym を持ち、date は null（削除させる）', () => {
    const r = parseLedgerRange({ ym: '2026-03' }, TODAY);
    expect(ledgerRangeParams(r)).toEqual({ date: null, ym: '2026-03' });
  });
});

describe('ledgerApiArgs', () => {
  /**
   * ★このモジュールで最重要の1本。
   * 単日モードで dateTo を渡すと後端が範囲サマリーへ落ち、繰越が消える。
   */
  it('日モードは dateTo を含まない（undefined）', () => {
    const r = parseLedgerRange({ date: '2026-08-03' }, TODAY);
    const args = ledgerApiArgs(r);
    expect(args.date).toBe('2026-08-03');
    expect(args.dateTo).toBeUndefined();
    expect('dateTo' in args).toBe(false);
  });

  it('月モードは dateFrom/dateTo を両方持つ', () => {
    const r = parseLedgerRange({ ym: '2026-08' }, TODAY);
    expect(ledgerApiArgs(r)).toEqual({ date: '2026-08-01', dateTo: '2026-08-31' });
  });
});

describe('canShiftLedgerRange / shiftLedgerRange', () => {
  it('前へは常に送れる', () => {
    const r = parseLedgerRange({ ym: '2026-08' }, TODAY);
    expect(canShiftLedgerRange(r, -1, TODAY)).toBe(true);
  });

  it('当月から次へは送れない', () => {
    const r = parseLedgerRange({ ym: '2026-08' }, TODAY);
    expect(canShiftLedgerRange(r, 1, TODAY)).toBe(false);
  });

  it('過去月から次へは送れる', () => {
    const r = parseLedgerRange({ ym: '2026-07' }, TODAY);
    expect(canShiftLedgerRange(r, 1, TODAY)).toBe(true);
  });

  it('今日から次の日へは送れない（未来日）', () => {
    const r = parseLedgerRange({ date: TODAY }, TODAY);
    expect(canShiftLedgerRange(r, 1, TODAY)).toBe(false);
  });

  it('昨日から次の日（今日）へは送れる', () => {
    const r = parseLedgerRange({ date: '2026-08-17' }, TODAY);
    expect(canShiftLedgerRange(r, 1, TODAY)).toBe(true);
  });

  it('月を1つ進める・戻す', () => {
    const r = parseLedgerRange({ ym: '2026-08' }, TODAY);
    expect(shiftLedgerRange(r, -1)).toMatchObject({ year: 2026, month: 7 });
    expect(shiftLedgerRange(r, 1)).toMatchObject({ year: 2026, month: 9 });
  });

  it('年をまたぐ月送り', () => {
    const r = parseLedgerRange({ ym: '2026-01' }, TODAY);
    expect(shiftLedgerRange(r, -1)).toMatchObject({ year: 2025, month: 12 });
  });

  it('日を1つ進める・戻す（月またぎ）', () => {
    const r = parseLedgerRange({ date: '2026-09-01' }, TODAY);
    expect(shiftLedgerRange(r, -1)).toMatchObject({ dateFrom: '2026-08-31' });
  });
});

describe('toLedgerDay / toLedgerMonth', () => {
  it('当月を見ているときは今日へ切り替える', () => {
    const r = parseLedgerRange({ ym: '2026-08' }, TODAY);
    expect(toLedgerDay(r, TODAY)).toEqual({ mode: 'day', dateFrom: TODAY, dateTo: TODAY });
  });

  /** ★3月の帳簿を見ていて日モードへ切替えたら8月へ飛ぶ、を防ぐ回帰止め */
  it('過去月を見ているときはその月の末日へ切り替える（今日へは飛ばない）', () => {
    const r = parseLedgerRange({ ym: '2026-03' }, TODAY);
    const day = toLedgerDay(r, TODAY);
    expect(day).toEqual({ mode: 'day', dateFrom: '2026-03-31', dateTo: '2026-03-31' });
  });

  it('未来月（表示上あり得るが）を見ていてもその月の末日へ切り替える', () => {
    const r = parseLedgerRange({ ym: '2026-12' }, TODAY);
    expect(toLedgerDay(r, TODAY)).toMatchObject({ dateFrom: '2026-12-31' });
  });

  it('日モードから月モードへ戻すと、その日が属する月が開く', () => {
    const r = parseLedgerRange({ date: '2026-03-15' }, TODAY);
    expect(toLedgerMonth(r)).toMatchObject({ year: 2026, month: 3, dateFrom: '2026-03-01', dateTo: '2026-03-31' });
  });

  it('既に月モードなら何もしない（同一の型で返す）', () => {
    const r = parseLedgerRange({ ym: '2026-08' }, TODAY);
    expect(toLedgerMonth(r)).toEqual(r);
  });

  it('既に日モードなら何もしない', () => {
    const r = parseLedgerRange({ date: '2026-08-03' }, TODAY);
    expect(toLedgerDay(r, TODAY)).toEqual(r);
  });
});

describe('previousLedgerRange', () => {
  it('日モードは前日', () => {
    const r = parseLedgerRange({ date: '2026-08-03' }, TODAY);
    expect(previousLedgerRange(r)).toEqual({ dateFrom: '2026-08-02', dateTo: '2026-08-02' });
  });

  it('月モードは前月まるごと', () => {
    const r = parseLedgerRange({ ym: '2026-08' }, TODAY);
    expect(previousLedgerRange(r)).toEqual({ dateFrom: '2026-07-01', dateTo: '2026-07-31' });
  });

  it('月初の前日は前月末日（月またぎ）', () => {
    const r = parseLedgerRange({ date: '2026-08-01' }, TODAY);
    expect(previousLedgerRange(r)).toEqual({ dateFrom: '2026-07-31', dateTo: '2026-07-31' });
  });

  it('1月の前月は前年12月（年またぎ）', () => {
    const r = parseLedgerRange({ ym: '2026-01' }, TODAY);
    expect(previousLedgerRange(r)).toEqual({ dateFrom: '2025-12-01', dateTo: '2025-12-31' });
  });
});

describe('sameRangeLastYear', () => {
  it('日モードは前年同日', () => {
    const r = parseLedgerRange({ date: '2026-08-03' }, TODAY);
    expect(sameRangeLastYear(r)).toEqual({ dateFrom: '2025-08-03', dateTo: '2025-08-03' });
  });

  it('月モードは前年同月まるごと', () => {
    const r = parseLedgerRange({ ym: '2026-08' }, TODAY);
    expect(sameRangeLastYear(r)).toEqual({ dateFrom: '2025-08-01', dateTo: '2025-08-31' });
  });
});

describe('rollingWindow', () => {
  /** ★基準は today ではなく range の末端 — 過去月を見ているときに直近90日を混ぜない */
  it('基準は range の末端であって today ではない', () => {
    const r = parseLedgerRange({ ym: '2026-03' }, TODAY);
    const w = rollingWindow(r, 90);
    expect(w.dateTo).toBe('2026-03-31');
    expect(w.dateFrom).toBe('2026-01-01'); // 3/31 を含めて逆算90日分＝1/1始まり
    expect(w.dateFrom < '2026-08-01').toBe(true); // 少なくとも8月側(todayの月)は混ざらない
  });

  it('日モードでもその日を末端に90日遡る', () => {
    const r = parseLedgerRange({ date: '2026-08-18' }, TODAY);
    const w = rollingWindow(r, 90);
    expect(w.dateTo).toBe('2026-08-18');
  });

  it('7日窓は末端含めてちょうど7日ぶん', () => {
    const r = parseLedgerRange({ date: '2026-08-18' }, TODAY);
    const w = rollingWindow(r, 7);
    expect(w).toEqual({ dateFrom: '2026-08-12', dateTo: '2026-08-18' });
  });
});

describe('isCurrentLedgerMonth', () => {
  it('当月なら true', () => {
    const r = parseLedgerRange({ ym: '2026-08' }, TODAY);
    expect(isCurrentLedgerMonth(r, TODAY)).toBe(true);
  });

  it('過去月なら false', () => {
    const r = parseLedgerRange({ ym: '2026-07' }, TODAY);
    expect(isCurrentLedgerMonth(r, TODAY)).toBe(false);
  });

  it('日モードは常に false（月の話ではないので）', () => {
    const r = parseLedgerRange({ date: TODAY }, TODAY);
    expect(isCurrentLedgerMonth(r, TODAY)).toBe(false);
  });
});
