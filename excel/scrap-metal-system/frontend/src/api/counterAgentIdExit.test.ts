import { afterEach, describe, expect, it, vi } from 'vitest';
import { COUNTER_POLL_TIMEOUT_MS, counterAgentClient, requestCounterIdExit } from './counterAgent';

/**
 * Codex 審査 #883: 平板の通路は長ポーリングに合わせて 35 秒待つ。「証明書がない」の知らせがそれを貰うと、
 * 網が黙って止まったとき客は 2 分半「呼んでいます」のまま。渡された待ち上限で切る。
 */
describe('requestCounterIdExit', () => {
  afterEach(() => vi.restoreAllMocks());

  it('🔴 渡された待ち上限をその 1 本にだけ付ける（通路の既定 35 秒を使わない）', async () => {
    const post = vi.spyOn(counterAgentClient, 'post').mockResolvedValue({ data: undefined });
    await requestCounterIdExit('s-1', 4_000);
    expect(post).toHaveBeenCalledWith('/counter-agent/id-exit-request', { sessionId: 's-1' }, { timeout: 4_000 });
    expect(counterAgentClient.defaults.timeout).toBe(COUNTER_POLL_TIMEOUT_MS);   // 通路そのものは変えない
  });
});
