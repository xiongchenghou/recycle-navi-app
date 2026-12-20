import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * 一键訂正（POST /slips/{id}/reopen-for-edit・裁定 362）の送り方（#91 レビュー）。
 * 版を送らないと、別の PC が先に直した伝票でも古い明細に新しい版が付いて上書きできてしまう。
 * 続き伝票の束は 1 つの要求で送る —— 後端が 1 つの取引で戻し、途中で断られたら束全体が元のまま。
 */

const post = vi.fn();
vi.mock('./client', () => ({ default: { post: (...a: unknown[]) => post(...a) } }));

const { slipApi } = await import('./slips');

describe('slipApi.reopenForEdit —— 版と束を送る', () => {
  beforeEach(() => { post.mockReset(); post.mockResolvedValue({ data: {} }); });

  it('画面が持つ版を送る', async () => {
    await slipApi.reopenForEdit(7, 3);
    expect(post).toHaveBeenCalledWith('/slips/7/reopen-for-edit', { version: 3 });
  });

  it('続き伝票の束は 1 つの要求で送る', async () => {
    await slipApi.reopenForEdit(7, 3, [{ id: 9, version: 2 }, { id: 8 }]);
    expect(post).toHaveBeenCalledWith('/slips/7/reopen-for-edit', { version: 3, group: [{ id: 9, version: 2 }, { id: 8 }] });
  });

  it('版が分からなければ送らない・空の束は付けない', async () => {
    await slipApi.reopenForEdit(7, undefined, []);
    expect(post).toHaveBeenCalledWith('/slips/7/reopen-for-edit', {});
  });
});
