import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * 伝票を結んだときの<b>証件の写しの行方</b>を画面へ返す契約（2026-09-18）。
 *
 * <h2>なぜ守りが要るか</h2>
 *
 * <p>本番で 4 回の受付が 4 回とも「写しを客へ移す」に失敗していたのに、
 * 後端は 204（本文なし）を返し、操作員の画面は完全に正常に見えていた。
 * 誰かがサーバのログを読むまで気付きようが無かった
 * （`degrade-silently-is-a-lie-on-screen`）。</p>
 *
 * <p>🔴 <b>「移す物が無かった」と「移せなかった」を混ぜないことが肝</b>。
 * 証件を読ませない普通の受付は毎回ここを通るので、混ぜると画面が毎回警告を出し、
 * 本当に失敗した日の警告がその中へ埋もれる。</p>
 */

const post = vi.fn();
vi.mock('./client', () => ({ default: { post: (...a: unknown[]) => post(...a) } }));

const { attachCounterSlip } = await import('./counter');

describe('attachCounterSlip —— 写しが移せたかを画面へ返す', () => {
  beforeEach(() => { post.mockReset(); });

  it('移せたときは handedOver=true', async () => {
    post.mockResolvedValue({ data: { attempted: true, handedOver: true, reason: null } });

    await expect(attachCounterSlip('s-1', 900, null)).resolves.toEqual({
      attempted: true, handedOver: true, reason: null,
    });
  });

  it('🔴 移せなかったときは handedOver=false と理由が返る（黙らない）', async () => {
    post.mockResolvedValue({
      data: { attempted: true, handedOver: false, reason: 'DataIntegrityViolationException' },
    });

    const res = await attachCounterSlip('s-1', 900, null);

    expect(res.attempted).toBe(true);
    expect(res.handedOver).toBe(false);
    expect(res.reason).toBe('DataIntegrityViolationException');
  });

  it('🔴 移す写しが無かった便は attempted=false（＝正常。警告の材料にしない）', async () => {
    post.mockResolvedValue({ data: { attempted: false, handedOver: false, reason: null } });

    const res = await attachCounterSlip('s-1', 900, null);

    expect(res.attempted).toBe(false);
  });

  /**
   * ⚠️ 前端だけ先に出た版・後端が旧い版（204 で本文なし）と組み合わさる窓がある。
   * そこで <b>handedOver=false を素直に返すと、毎回「移せませんでした」の警告が出る</b> ——
   * 実際には移せているかもしれないのに。判らないときは黙るほうを選ぶ。
   */
  it('🔴 旧い後端の 204（本文なし）では警告を出さない顔にする', async () => {
    post.mockResolvedValue({ data: undefined });

    const res = await attachCounterSlip('s-1', 900, null);

    expect(res.attempted).toBe(false);
    expect(res.handedOver).toBe(false);
  });

  it('宛先は従来どおり。個人客は contactId=null を明示して送る', async () => {
    post.mockResolvedValue({ data: { attempted: false, handedOver: false, reason: null } });

    await attachCounterSlip('abc-123', 42, null);

    expect(post).toHaveBeenCalledWith('/counter/sessions/abc-123/attach-slip',
      { slipId: 42, contactId: null });
  });

  /* 🔴 便5: 法人は「今日来た担当者」の写しとして入る。ここが落ちると
     一社の 2 人目の運転手の写しが 1 人目を<b>上書き</b>し、画面にも記録にも何も出ない。 */
  it('法人は担当者の id を載せる', async () => {
    post.mockResolvedValue({ data: { attempted: true, handedOver: true, reason: null } });

    await attachCounterSlip('abc-123', 42, 7);

    expect(post).toHaveBeenCalledWith('/counter/sessions/abc-123/attach-slip',
      { slipId: 42, contactId: 7 });
  });
});
