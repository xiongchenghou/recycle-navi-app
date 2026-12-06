import { describe, it, expect } from 'vitest';
import {
  ARCHIVE_FLOOR_DATE,
  crossesArchiveFloor,
  periodPresetRange,
} from './purchaseMatrixPeriod';

/** 実行日に依存させない — 基準日は必ず引数で固定する */
const AUG_15 = new Date(2026, 7, 15); // 2026-08-15
const MAR_01 = new Date(2026, 2, 1);  // 2026-03-01(前月が28日で終わる年)
const JAN_10 = new Date(2026, 0, 10); // 2026-01-10(前月が前年12月)

describe('periodPresetRange', () => {
  it('今月: 月初から今日まで', () => {
    expect(periodPresetRange('thisMonth', AUG_15)).toEqual({
      dateFrom: '2026-08-01',
      dateTo: '2026-08-15',
    });
  });

  it('先月: 前月の1日から末日まで(今日を跨がない)', () => {
    expect(periodPresetRange('lastMonth', AUG_15)).toEqual({
      dateFrom: '2026-07-01',
      dateTo: '2026-07-31',
    });
  });

  it('先月: 月末が28日の月でも末日を自前で計算しない', () => {
    expect(periodPresetRange('lastMonth', MAR_01)).toEqual({
      dateFrom: '2026-02-01',
      dateTo: '2026-02-28',
    });
  });

  it('先月: 1月なら前年12月へ跨ぐ', () => {
    expect(periodPresetRange('lastMonth', JAN_10)).toEqual({
      dateFrom: '2025-12-01',
      dateTo: '2025-12-31',
    });
  });

  it('今年: 1月1日から今日まで', () => {
    expect(periodPresetRange('thisYear', AUG_15)).toEqual({
      dateFrom: '2026-01-01',
      dateTo: '2026-08-15',
    });
  });

  it('直近30日: 両端を含めて30日(既定の直近14日と同じ数え方)', () => {
    expect(periodPresetRange('last30', AUG_15)).toEqual({
      dateFrom: '2026-07-17', // 8/15 を含めて30日 = 7/17
      dateTo: '2026-08-15',
    });
  });

  it('直近30日: 月を跨いでも日付演算が破綻しない', () => {
    expect(periodPresetRange('last30', JAN_10)).toEqual({
      dateFrom: '2025-12-12',
      dateTo: '2026-01-10',
    });
  });

  it('月初1日でも「今月」は自分自身の1日を返す(0日や前月にならない)', () => {
    expect(periodPresetRange('thisMonth', MAR_01)).toEqual({
      dateFrom: '2026-03-01',
      dateTo: '2026-03-01',
    });
  });
});

describe('crossesArchiveFloor', () => {
  it('アーカイブ退避日より前なら注記を出す', () => {
    expect(crossesArchiveFloor('2026-08-31')).toBe(true);
  });

  it('退避日ちょうどは出さない(その日のデータは public に在る)', () => {
    expect(crossesArchiveFloor(ARCHIVE_FLOOR_DATE)).toBe(false);
  });

  it('退避日より後は出さない', () => {
    expect(crossesArchiveFloor('2026-09-02')).toBe(false);
  });

  it('境界は引数で差し替えられる(将来アーカイブが増えても1箇所で済む)', () => {
    expect(crossesArchiveFloor('2026-09-02', '2026-10-01')).toBe(true);
  });
});
