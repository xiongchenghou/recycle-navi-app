import { describe, expect, it, vi } from 'vitest';
import { NO_ID_ATTEMPT_TIMEOUT_MS, NO_ID_RETRY_DELAYS_MS, NO_ID_TOTAL_DEADLINE_MS, sendNoIdNotice } from './counterNoIdNotice';

/**
 * 🔴 本番 10-17: 平板の「証明書がない」は送れなかったら黙っていた（catch で return）。
 * 1 回目 + 3 回の送り直し（間をあけて）。全部だめなら FAILED を返す —— 画面が「直接お声がけください」を出す。
 */
describe('「証明書がない」を PC へ届ける', () => {
  const sleeps = () => { const waited: number[] = []; return { waited, sleep: async (ms: number) => { waited.push(ms); } }; };

  it('1 回で届けば SENT（待たない）', async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    const { waited, sleep } = sleeps();
    await expect(sendNoIdNotice(send, { sleep })).resolves.toBe('SENT');
    expect(send).toHaveBeenCalledTimes(1);
    expect(waited).toEqual([]);
  });

  it('途中で届けば SENT。間は 1 秒・2 秒と延ばす', async () => {
    const send = vi.fn().mockRejectedValueOnce(new Error('net')).mockRejectedValueOnce(new Error('409')).mockResolvedValue(undefined);
    const { waited, sleep } = sleeps();
    await expect(sendNoIdNotice(send, { sleep })).resolves.toBe('SENT');
    expect(send).toHaveBeenCalledTimes(3);
    expect(waited).toEqual([1_000, 2_000]);
  });

  it('🔴 1 回目 + 3 回送り直してもだめなら FAILED（黙って終わらない）', async () => {
    const send = vi.fn().mockRejectedValue(new Error('409'));
    const { waited, sleep } = sleeps();
    await expect(sendNoIdNotice(send, { sleep })).resolves.toBe('FAILED');
    expect(send).toHaveBeenCalledTimes(1 + NO_ID_RETRY_DELAYS_MS.length);
    expect(NO_ID_RETRY_DELAYS_MS.length).toBe(3);
    expect(waited).toEqual([...NO_ID_RETRY_DELAYS_MS]);
  });

  it('待っている間に受付が替わったら（次の客・取消）送り直さずに ABANDONED', async () => {
    const send = vi.fn().mockRejectedValue(new Error('net'));
    let alive = true;
    const sleep = async () => { alive = false; };
    await expect(sendNoIdNotice(send, { sleep, alive: () => alive })).resolves.toBe('ABANDONED');
    expect(send).toHaveBeenCalledTimes(1);
  });
  /*
   * Codex 審査 #883: 平板の通路は長ポーリング用に 35 秒待つ。網が黙って止まると 4 回で最悪 2 分半「呼んでいます」のまま。
   * 1 回ごとに短い待ち上限を渡し、全体にも締切を置く。
   */
  it('🔴 毎回、短い待ち上限を渡す（長ポーリングの 35 秒を貰わない）', async () => {
    const send = vi.fn().mockRejectedValue(new Error('timeout'));
    const { sleep } = sleeps();
    await sendNoIdNotice(send, { sleep });
    expect(send.mock.calls.map((c) => c[0])).toEqual(Array(4).fill(NO_ID_ATTEMPT_TIMEOUT_MS));
    expect(NO_ID_ATTEMPT_TIMEOUT_MS).toBeLessThanOrEqual(5_000);
  });

  it('🔴 1 回ごとに待ち上限いっぱい掛かっても、締切（15 秒）までに FAILED を返す', async () => {
    let clock = 0;
    const send = vi.fn().mockImplementation(async (timeoutMs: number) => { clock += timeoutMs; throw new Error('timeout'); });
    const sleep = async (ms: number) => { clock += ms; };
    await expect(sendNoIdNotice(send, { sleep, now: () => clock })).resolves.toBe('FAILED');
    expect(clock).toBeLessThanOrEqual(NO_ID_TOTAL_DEADLINE_MS);
    expect(send).toHaveBeenCalledTimes(3);   // 4 回目は締切を越えるので送らない
  });
});
