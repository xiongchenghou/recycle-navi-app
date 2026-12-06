import { describe, expect, it } from 'vitest';
import type { StaleAfterSign } from '../api/legalLedger';
import {
  canRefreshStale, formatAttachedAt, isStaleListTruncated, staleRefreshOutcome, staleRows,
  STALE_AFTER_SIGN_DEFAULT_FROM,
} from './legalLedgerStaleAfterSign';

const preview = (over: Partial<StaleAfterSign> = {}): StaleAfterSign => ({
  count: 2, slipNos: [900001, 900002], applied: false, rewritten: 0, remaining: 2,
  rows: [{ slipNo: 900001, attachedAt: '2026-09-26T10:05:12.345' }, { slipNo: 900002, attachedAt: '2026-09-26T14:30:00' }],
  ...over,
});

describe('署名後の台帳補い', () => {
  it('既定の起点は Web 伝票の商用開始日（後端の 30 日に任せると本番の 2 枚が窓の外になる）', () => {
    expect(STALE_AFTER_SIGN_DEFAULT_FROM).toBe('2026-09-26');
  });

  it('結んだ時刻は分まで・読めなければ —', () => {
    expect(formatAttachedAt('2026-09-26T10:05:12.345')).toBe('2026-09-26 10:05');
    expect(formatAttachedAt('2026-09-26 10:05:00')).toBe('2026-09-26 10:05');
    expect(formatAttachedAt(null)).toBe('—');
    expect(formatAttachedAt('壊れた値')).toBe('—');
  });

  it('旧い後端（rows なし）でも番号だけは並べる', () => {
    expect(staleRows(preview({ rows: undefined }))).toEqual([
      { slipNo: 900001, attachedAt: null }, { slipNo: 900002, attachedAt: null },
    ]);
    expect(staleRows(null)).toEqual([]);
  });

  it('書き直す釦: 数えた結果に 1 枚以上あるときだけ押せる', () => {
    const D = '2026-09-26';
    expect(canRefreshStale(preview(), false, D, D)).toBe(true);
    expect(canRefreshStale(preview(), true, D, D)).toBe(false);
    expect(canRefreshStale(preview({ count: 0, slipNos: [], rows: [], remaining: 0 }), false, D, D)).toBe(false);
    expect(canRefreshStale(null, false, D, D)).toBe(false);
    expect(canRefreshStale(preview({ applied: true }), false, D, D), '書いた後の返事でもう一度押させない（数え直してから）').toBe(false);
  });

  it('起点が空、または数えた日と画面の日が違えば押せない（見えない日で書き直さない）', () => {
    expect(canRefreshStale(preview(), false, '', '2026-09-26'), '日付を消したら前の数で押させない').toBe(false);
    expect(canRefreshStale(preview(), false, '', ''), '空の起点で数えた体にもしない').toBe(false);
    expect(canRefreshStale(preview(), false, '2026-10-01', '2026-09-26'), '日を変えて数え直す前').toBe(false);
    expect(canRefreshStale(preview(), false, '2026-10-01', null)).toBe(false);
  });

  it('一覧が上限で切れているかは件数と行数で決める', () => {
    expect(isStaleListTruncated(preview())).toBe(false);
    expect(isStaleListTruncated(preview({ count: 250 }))).toBe(true);
    expect(isStaleListTruncated(preview({ applied: true, remaining: 0, rows: [] }))).toBe(false);
  });

  it('結果は「残りが 0 か」だけで分ける', () => {
    expect(staleRefreshOutcome(preview({ applied: true, rewritten: 2, remaining: 0, rows: [] })))
      .toEqual({ kind: 'allDone', rewritten: 2 });
    expect(staleRefreshOutcome(preview({ applied: true, rewritten: 2, remaining: 1 })))
      .toEqual({ kind: 'partial', rewritten: 2, remaining: 1 });
  });
});
