import { describe, expect, it, vi } from 'vitest';
import type { CounterSession } from '../api/counter';
import { createCounterCollectionFlight } from './counterCollectionFlight';
const pending = { id: 'receipt', status: 'COMPLETED' } as CounterSession;
const collected = { ...pending, collectedAt: '2026-09-30T16:00:00' };
describe('受取は同じ受付につき一本。通信結果不明は読んで確かめる', () => {
  it('poll/手動/印刷が同時でもPOSTは一回', async () => {
    let release!: (s: CounterSession) => void;
    const read = vi.fn().mockResolvedValue(pending);
    const post = vi.fn(() => new Promise<CounterSession>(r => { release = r; }));
    const take = createCounterCollectionFlight(read, post);
    const first = take('receipt'); const second = take('receipt');
    expect(first).toBe(second);
    await Promise.resolve(); release(collected);
    expect(await first).toBe(collected); expect(post).toHaveBeenCalledTimes(1);
  });
  it('POST応答だけ失った時、再読取で受取済みなら重ねてPOSTしない', async () => {
    const read = vi.fn().mockResolvedValueOnce(pending).mockResolvedValue(collected);
    const post = vi.fn().mockRejectedValue(new Error('response lost'));
    const take = createCounterCollectionFlight(read, post);
    expect(await take('receipt')).toBe(collected);
    expect(await take('receipt')).toBe(collected); expect(post).toHaveBeenCalledTimes(1);
  });
  it('未受取の失敗は再試行でき、try-once印を残さない', async () => {
    const read = vi.fn().mockResolvedValue(pending);
    const post = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(collected);
    const take = createCounterCollectionFlight(read, post);
    await expect(take('receipt')).rejects.toThrow('offline');
    expect(await take('receipt')).toBe(collected); expect(post).toHaveBeenCalledTimes(2);
  });
  it('別の受付を同じflightや結果として扱わない', async () => {
    const read = vi.fn(async (id: string) => ({ ...pending, id, collectedAt: 'now' }));
    const post = vi.fn(); const take = createCounterCollectionFlight(read, post);
    expect((await take('A')).id).toBe('A'); expect((await take('B')).id).toBe('B'); expect(post).not.toHaveBeenCalled();
  });
});
