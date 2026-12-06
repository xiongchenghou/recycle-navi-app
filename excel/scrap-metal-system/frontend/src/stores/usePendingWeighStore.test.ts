import { beforeEach, describe, expect, it, vi } from 'vitest';

const pending = vi.hoisted(() => vi.fn());
vi.mock('../api/slipDrafts', () => ({ slipDraftApi: { pending } }));
import { usePendingWeighStore } from './usePendingWeighStore';

const row = (id: number, plateNo = '1234') => ({ id, plateNo, holderName: 'A' });

beforeEach(() => {
  pending.mockReset();
  usePendingWeighStore.setState({ rows: [], loaded: false });
});

describe('usePendingWeighStore.refresh —— 30 秒ごとの取り直し（性能体検：静置で開単頁全体が描き直されていた）', () => {
  it('🔴 中身が同じなら rows の参照を変えない（購読者＝開単頁が描き直さない）', async () => {
    pending.mockResolvedValue({ data: [row(1), row(2)] });
    await usePendingWeighStore.getState().refresh();
    const first = usePendingWeighStore.getState().rows;
    let notified = 0;
    const unsub = usePendingWeighStore.subscribe(() => { notified++; });
    pending.mockResolvedValue({ data: [row(1), row(2)] });
    await usePendingWeighStore.getState().refresh();
    unsub();
    expect(usePendingWeighStore.getState().rows).toBe(first);
    expect(notified, '何も変わっていないので購読者へ知らせない').toBe(0);
  });

  it('🔴 空の一覧が空のまま返っても同じ（静置でいちばん多い形）', async () => {
    pending.mockResolvedValue({ data: [] });
    await usePendingWeighStore.getState().refresh();
    const first = usePendingWeighStore.getState().rows;
    expect(usePendingWeighStore.getState().loaded).toBe(true);
    pending.mockResolvedValue({ data: [] });
    await usePendingWeighStore.getState().refresh();
    expect(usePendingWeighStore.getState().rows).toBe(first);
  });

  it('最初の 1 回は空でも loaded を立てる', async () => {
    pending.mockResolvedValue({ data: [] });
    await usePendingWeighStore.getState().refresh();
    expect(usePendingWeighStore.getState().loaded).toBe(true);
  });

  it('中身が変われば新しい一覧になる', async () => {
    pending.mockResolvedValue({ data: [row(1)] });
    await usePendingWeighStore.getState().refresh();
    pending.mockResolvedValue({ data: [row(1, '5678')] });
    await usePendingWeighStore.getState().refresh();
    expect(usePendingWeighStore.getState().rows).toEqual([row(1, '5678')]);
  });

  it('取れなかったときは前の一覧を残す', async () => {
    pending.mockResolvedValue({ data: [row(1)] });
    await usePendingWeighStore.getState().refresh();
    const first = usePendingWeighStore.getState().rows;
    pending.mockRejectedValue(new Error('x'));
    await usePendingWeighStore.getState().refresh();
    expect(usePendingWeighStore.getState().rows).toBe(first);
  });
});
