import { describe, expect, it, vi } from 'vitest';
import { REMARKS_TIMEOUT_MS, readCommonRemarks, remarkClearable, remarkPicked } from './fieldRemark';

describe('よく使う備考（大王 11-01 改動清单 第二版 第 6 条）', () => {
  it('口の答えをそのまま（PC の▼の順）', async () => {
    expect(await readCommonRemarks({ commonRemarks: async () => ({ ok: true, remarks: ['雨濡れあり', '袋込み'] }) })).toEqual(['雨濡れあり', '袋込み']);
  });

  it('口が無い・失敗・中断・投げたは空（字を打つ欄だけ）', async () => {
    expect(await readCommonRemarks({})).toEqual([]);
    expect(await readCommonRemarks({ commonRemarks: async () => ({ ok: false, status: 500 }) })).toEqual([]);
    expect(await readCommonRemarks({ commonRemarks: async () => ({ aborted: true }) })).toEqual([]);
    expect(await readCommonRemarks({ commonRemarks: async () => { throw new Error('x'); } })).toEqual([]);
  });

  it('時間切れは中断して空（4 秒）', async () => {
    expect(REMARKS_TIMEOUT_MS).toBe(4000);
    vi.useFakeTimers();
    try {
      let seen: AbortSignal | null = null;
      const p = readCommonRemarks({
        commonRemarks: ({ signal }) => { seen = signal; return new Promise((res) => signal.addEventListener('abort', () => res({ aborted: true }))); },
      });
      vi.advanceTimersByTime(3999);
      expect(seen!.aborted).toBe(false);
      vi.advanceTimersByTime(1);
      expect(seen!.aborted).toBe(true);
      expect(await p).toEqual([]);
    } finally { vi.useRealTimers(); }
  });

  it('remarkPicked は前後の空白を無視して同じ字なら真', () => {
    expect(remarkPicked('袋込み', '袋込み')).toBe(true);
    expect(remarkPicked(' 袋込み ', '袋込み')).toBe(true);
    expect(remarkPicked('袋込み・油付き', '袋込み')).toBe(false);
  });

  it('remarkClearable は字があるときだけ', () => {
    expect(remarkClearable('')).toBe(false);
    expect(remarkClearable(' ')).toBe(true);
    expect(remarkClearable('袋込み')).toBe(true);
  });
});
