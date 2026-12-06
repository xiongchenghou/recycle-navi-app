import { describe, expect, it } from 'vitest';
import type { ApiClient } from '../api/client';
import type { ApiResult, PollResponse } from '../api/types';
import { buildConfig, type AgentConfig } from '../config';
import type { Logger } from '../log';
import type { ScannerBackend } from '../scan/ScannerBackend';
import { createAgentState } from './agentState';
import { createPollLoop, LONG_POLL_MIN_MS } from './loop';
import type { Runner } from './runner';

/**
 * 長ポーリング後の巡回間隔。
 *
 * 🔴 サーバーが 25 秒抱えてから空で返したのに、そこから更に 3 秒眠ると、
 * **その 3 秒はサーバー側に待ち手が 1 人も居ない**。その隙に入った依頼は
 * 次の巡回まで宙吊りになり、長ポーリングで詰めた分をそのまま失う。
 *
 * 🔴 かといって「空なら即座に繋ぎ直す」と書くと、**長ポーリングを知らない古いサーバー**は
 * 空を即返すので熱いループになる。判断はかかった時間で行う。
 */

function cfg(): AgentConfig {
  return buildConfig(
    {
      API_BASE_URL: 'http://127.0.0.1:1/api',
      ALLOW_INSECURE_API: 'true',
      SCANNER_AGENT_KEY: 'unit-test-key',
      SCAN_BACKEND: 'wia',
      PRINT_BACKEND: 'none',
      POLL_INTERVAL_MS: '3000',
      POLL_INTERVAL_BUSY_MS: '5000',
    },
    { hostname: () => 'TEST-PC', tmpdir: () => '/tmp' }
  );
}

const SILENT: Logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  prune: () => {},
};

const SCANNER: ScannerBackend = {
  name: 'wia',
  healthCheck: async () => ({ ok: true }),
  scan: async () => {
    throw new Error('not used');
  },
};

const RUNNER: Runner = { run: async () => {} };

const EMPTY_POLL: ApiResult<PollResponse> = { ok: true, status: 200, data: { job: null } };

/** poll に `took` ミリ秒かかったことにする（時計は手で進める）。 */
function harness(took: number, result: ApiResult<PollResponse> = EMPTY_POLL) {
  let clock = 1_000_000;
  const api = {
    poll: async () => {
      clock += took;
      return result;
    },
  } as unknown as ApiClient;

  const loop = createPollLoop({
    config: cfg(),
    api,
    scanner: SCANNER,
    runner: RUNNER,
    state: createAgentState(),
    logger: SILENT,
    now: () => clock,
    sleep: async () => {},
    random: () => 0.5,
  });
  return loop;
}

describe('poll loop — reconnecting after a long poll', () => {
  it('reconnects immediately when the server held the request', async () => {
    const loop = harness(25_000);
    await loop.tick();
    expect(loop.intervalMs()).toBe(0);
  });

  it('keeps the normal interval when the server answered right away (old server)', async () => {
    // 長ポーリングを知らないサーバーは空を即返す。ここで 0 にすると熱いループになる。
    const loop = harness(20);
    await loop.tick();
    expect(loop.intervalMs()).toBe(3000);
  });

  it('keeps the normal interval just below the threshold', async () => {
    const loop = harness(LONG_POLL_MIN_MS - 1);
    await loop.tick();
    expect(loop.intervalMs()).toBe(3000);
  });

  it('falls back to the backoff when the poll failed, however long it took', async () => {
    // タイムアウト（35 秒）を「サーバーが抱えていた」と読むと、
    // 繋がっていないのに全速で叩き続けることになる。
    const loop = harness(35_000, {
      ok: false,
      status: 0,
      kind: 'timeout',
      retryable: true,
      body: 'timeout after 35000ms',
    });
    await loop.tick();
    expect(loop.intervalMs()).toBeGreaterThan(0);
  });

  it('does not read a failed poll as "the server was holding it"', async () => {
    // `Retry-After: 0` はバックオフを 0 にするので、判断が所要時間の枝へ落ちてくる
    // 唯一の失敗経路。ここで 35 秒を「抱えていた」と読むと、繋がっていない相手へ
    // 間隔ゼロで投げ続けることになる。
    const loop = harness(35_000, {
      ok: false,
      status: 503,
      kind: 'http',
      retryable: true,
      body: 'service unavailable',
      retryAfterMs: 0,
    });
    await loop.tick();
    expect(loop.intervalMs()).toBe(3000);
  });

  it('goes back to the normal interval once a fast poll follows a long one', async () => {
    let took = 25_000;
    let clock = 1_000_000;
    const api = {
      poll: async () => {
        clock += took;
        return EMPTY_POLL;
      },
    } as unknown as ApiClient;
    const loop = createPollLoop({
      config: cfg(),
      api,
      scanner: SCANNER,
      runner: RUNNER,
      state: createAgentState(),
      logger: SILENT,
      now: () => clock,
      sleep: async () => {},
    });

    await loop.tick();
    expect(loop.intervalMs()).toBe(0);
    took = 20;
    await loop.tick();
    expect(loop.intervalMs()).toBe(3000);
  });
});
