import { beforeEach, describe, expect, it, vi } from 'vitest';

const post = vi.hoisted(() => vi.fn());
vi.mock('./client', () => ({ default: { post: (...args: unknown[]) => post(...args), get: vi.fn() } }));

import { expenseAccountApi, QUICK_CREATE_TIMEOUT_MS } from './expenseAccounts';

describe('「＋ 新科目」の作成だけに待ち時間を掛ける', () => {
  beforeEach(() => { post.mockReset(); post.mockResolvedValue({ data: {} }); });

  it('この要求にだけ timeout を付ける（全体の axios 設定は変えない）', async () => {
    await expenseAccountApi.quickCreate({ name: '清掃用品', majorCategory: '経費' });
    expect(post).toHaveBeenCalledWith('/expense-accounts/quick', { name: '清掃用品', majorCategory: '経費' }, { timeout: QUICK_CREATE_TIMEOUT_MS });
    expect(QUICK_CREATE_TIMEOUT_MS).toBeGreaterThan(0);
    expect(QUICK_CREATE_TIMEOUT_MS).toBeLessThanOrEqual(30_000);
  });
});
