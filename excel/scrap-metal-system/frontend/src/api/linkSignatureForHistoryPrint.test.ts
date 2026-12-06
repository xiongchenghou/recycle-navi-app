import { beforeEach, describe, expect, it, vi } from 'vitest';

const post = vi.fn();
vi.mock('./client', () => ({ default: { post: (...a: unknown[]) => post(...a) } }));

const { linkSignatureForHistoryPrint } = await import('./counter');

/** 履歴の印刷前に署名を結ぶ口（裁定 252〔仮番〕）。🔴 失敗しても投げない —— 印刷を止めない。 */
describe('linkSignatureForHistoryPrint', () => {
  beforeEach(() => { post.mockReset(); });

  it('伝票 id の口へ POST して結果をそのまま返す', async () => {
    post.mockResolvedValue({ data: { linked: true, reason: 'LINKED', count: 1, slipIds: [7] } });
    await expect(linkSignatureForHistoryPrint(7)).resolves.toEqual({ linked: true, reason: 'LINKED', count: 1, slipIds: [7] });
    // 🔴 待つ上限つき —— 返らない後端で印刷を止めない
    expect(post).toHaveBeenCalledWith('/counter/slips/7/link-signature-for-print', undefined, { timeout: 5_000 });
  });

  it('本文が無ければ null', async () => {
    post.mockResolvedValue({ data: undefined });
    await expect(linkSignatureForHistoryPrint(7)).resolves.toBeNull();
  });

  it('通信が失敗しても投げずに null（印刷は続ける）', async () => {
    post.mockImplementation(() => Promise.reject(new Error('network')));
    await expect(linkSignatureForHistoryPrint(7)).resolves.toBeNull();
  });
});

/** 履歴から刷った後の「印刷を出した」（裁定 253〔仮番〕）。伝票 id の口へ POST する */
describe('markSlipPrintSent', () => {
  beforeEach(() => { post.mockReset(); });

  it('伝票 id の口へ POST する', async () => {
    post.mockResolvedValue({});
    const { markSlipPrintSent } = await import('./counter');
    await markSlipPrintSent(7);
    expect(post).toHaveBeenCalledWith('/counter/slips/7/print-sent');
  });
});

/** 結べた後の後始末を 1 枚やり直す（監査 08-swallow P1）。🔴 投げない —— 失敗は null（直っていない扱い） */
describe('retryPostAttach', () => {
  beforeEach(() => { post.mockReset(); });

  it('伝票 id の口へ POST し、待つ上限つき', async () => {
    post.mockResolvedValue({ data: { ok: true, reason: null } });
    const { retryPostAttach } = await import('./counter');
    await expect(retryPostAttach(7)).resolves.toEqual({ ok: true, reason: null });
    expect(post).toHaveBeenCalledWith('/counter/slips/7/retry-post-attach', undefined, { timeout: 15_000 });
  });

  it('通信が失敗しても投げずに null', async () => {
    post.mockImplementation(() => Promise.reject(new Error('network')));
    const { retryPostAttach } = await import('./counter');
    await expect(retryPostAttach(7)).resolves.toBeNull();
  });
});
