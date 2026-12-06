import { describe, expect, it, vi } from 'vitest';
import { COUNTER_LINK_UNSTABLE_AFTER_FAILURES, counterLinkUnstable, sendNotMe } from './counterTabletHonesty';

describe('A1 接客中の通信不安定', () => {
  it('1 回落ちただけでは光らせない（客の前で瞬かせない）', () => {
    expect(counterLinkUnstable(0)).toBe(false);
    expect(counterLinkUnstable(1)).toBe(false);
  });
  it('🔴 続けて落ちたら出す', () => {
    expect(COUNTER_LINK_UNSTABLE_AFTER_FAILURES).toBe(2);
    expect(counterLinkUnstable(2)).toBe(true);
    expect(counterLinkUnstable(9)).toBe(true);
  });
});

describe('A2 「私ではありません」を届ける', () => {
  const sleep = async () => undefined;
  const httpError = (status: number) => Object.assign(new Error(String(status)), { response: { status } });

  it('届けば SENT', async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    await expect(sendNotMe(send, { sleep })).resolves.toBe('SENT');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('🔴 届かなければ FAILED（黙ってお礼を出さない）', async () => {
    const send = vi.fn().mockRejectedValue(new Error('network'));
    await expect(sendNotMe(send, { sleep })).resolves.toBe('FAILED');
    expect(send.mock.calls.length).toBeGreaterThan(1);
  });

  it('🔴 404（受付はもう終わっている）は届いたと数える —— 前の便が届いていた・PC が先に取り消した', async () => {
    const send = vi.fn().mockRejectedValueOnce(new Error('network')).mockRejectedValue(httpError(404));
    await expect(sendNotMe(send, { sleep })).resolves.toBe('SENT');
  });

  it('404 以外の HTTP 失敗は届いていない', async () => {
    const send = vi.fn().mockRejectedValue(httpError(500));
    await expect(sendNotMe(send, { sleep })).resolves.toBe('FAILED');
  });

  it('待っている間に受付が替われば送り直さない', async () => {
    const send = vi.fn().mockRejectedValue(new Error('network'));
    await expect(sendNotMe(send, { sleep, alive: () => false })).resolves.toBe('ABANDONED');
    expect(send).toHaveBeenCalledTimes(1);
  });
});
