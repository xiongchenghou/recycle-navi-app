import { describe, it, expect, vi, afterEach } from 'vitest';
import { awaitBounded } from './awaitBounded';

/**
 * 印刷前に署名の結び付けを待つ（2026-09-25 本番 No.100031: 署名の無い紙が出た）。
 * 🔴 待ちは必ず解ける —— 成功でも失敗でも上限でも。印刷を止めないため。
 */
afterEach(() => { vi.useRealTimers(); });

describe('awaitBounded', () => {
  it('待つものが無ければ即 none', async () => {
    await expect(awaitBounded(null, 5000)).resolves.toBe('none');
    await expect(awaitBounded(undefined, 5000)).resolves.toBe('none');
  });

  it('終われば done（上限より前に）', async () => {
    await expect(awaitBounded(Promise.resolve(), 5000)).resolves.toBe('done');
  });

  it('失敗しても done —— 待ちは解け、投げない（印刷を止めない）', async () => {
    await expect(awaitBounded(Promise.reject(new Error('attach failed')), 5000)).resolves.toBe('done');
  });

  it('終わらなければ上限で timeout —— 永遠には待たない', async () => {
    vi.useFakeTimers();
    const never = new Promise<void>(() => { /* 終わらない */ });
    const result = awaitBounded(never, 5000);
    await vi.advanceTimersByTimeAsync(4999);
    let settled = false;
    void result.then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toBe('timeout');
  });
});
