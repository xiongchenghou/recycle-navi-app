import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildConfig, type AgentConfig } from '../config';
import { createApiClient, MAX_RETRY_AFTER_MS, POLL_TIMEOUT_MS, pollTimeoutMs } from './client';

interface Recorded {
  method: string;
  url: string;
  key: string | undefined;
  contentType: string | undefined;
  body: string;
}

let server: http.Server;
let base: string;
let recorded: Recorded[];
/** 各リクエストへの応答を順に決める。足りなくなったら最後の物を使い回す。 */
let script: Array<{
  status: number;
  body?: string;
  headers?: Record<string, string>;
  hang?: boolean;
  /** 応答を遅らせる（長ポーリングの再現）。 */
  delayMs?: number;
}>;

beforeEach(async () => {
  recorded = [];
  script = [{ status: 200, body: '{"job":null}' }];
  server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      recorded.push({
        method: req.method ?? '',
        url: req.url ?? '',
        key: header(req, 'x-scanner-key'),
        contentType: header(req, 'content-type'),
        body: Buffer.concat(chunks).toString('utf8'),
      });
      const step = script[Math.min(recorded.length - 1, script.length - 1)];
      if (!step || step.hang) return; // 応答しない = タイムアウト経路
      const reply = () => {
        res.writeHead(step.status, { 'content-type': 'application/json', ...(step.headers ?? {}) });
        res.end(step.body ?? '{}');
      };
      if (step.delayMs) setTimeout(reply, step.delayMs).unref();
      else reply();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function header(req: http.IncomingMessage, name: string): string | undefined {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
}

function cfg(): AgentConfig {
  return buildConfig(
    {
      API_BASE_URL: base,
      ALLOW_INSECURE_API: 'true',
      SCANNER_AGENT_KEY: 'unit-test-key',
      SCAN_BACKEND: 'wia',
      PRINT_BACKEND: 'none',
      HTTP_TIMEOUT_MS: '400',
      UPLOAD_TIMEOUT_MS: '400',
    },
    { hostname: () => 'TEST-PC', tmpdir: () => '/tmp' }
  );
}

function harness(overrides: { now?: () => number } = {}) {
  const slept: number[] = [];
  const logs: Array<{ level: string; msg: string; fields?: Record<string, unknown> }> = [];
  const client = createApiClient({
    config: cfg(),
    logger: {
      debug: (m, f) => logs.push({ level: 'debug', msg: m, ...(f ? { fields: f } : {}) }),
      info: (m, f) => logs.push({ level: 'info', msg: m, ...(f ? { fields: f } : {}) }),
      warn: (m, f) => logs.push({ level: 'warn', msg: m, ...(f ? { fields: f } : {}) }),
      error: (m, f) => logs.push({ level: 'error', msg: m, ...(f ? { fields: f } : {}) }),
      prune: () => {},
    },
    sleep: async (ms) => {
      slept.push(ms);
    },
    now: overrides.now ?? (() => 0),
  });
  return { client, slept, logs };
}

const POLL = { agentId: 'TEST-PC', agentVersion: '1.0.0', scannerStatus: 'READY' as const };

describe('slip snapshot channel', () => {
  it('checks owned validity by GET and rejects missing or invalid deadlines', async () => {
    script = [{ status: 200, body: JSON.stringify({
      expiresAt: '2026-09-28T13:00:00Z', serverTime: '2026-09-28T12:59:00Z',
    }) }, { status: 200, body: '{"expiresAt":"invalid"}' }];
    const { client } = harness();
    expect((await client.slipPrintValidity!(7)).ok).toBe(true);
    expect((await client.slipPrintValidity!(7)).ok).toBe(false);
    expect(recorded[0]).toMatchObject({ method: 'GET', url: '/api/scanner-agent/jobs/slip-print/7/validity', key: 'unit-test-key' });
  });
  it('does not redirect or retry an invalid print job', async () => {
    script = [{ status: 302, headers: { location: `${base}/unrelated` } }];
    expect((await harness().client.slipPrintValidity!(7)).ok).toBe(false);
    expect(recorded).toHaveLength(1);
  });
  it('gets PDF bytes from the claimed-job route without interpreting JSON', async () => {
    script = [{ status: 200, body: '%PDF-synthetic', headers: { 'content-type': 'application/pdf' } }];
    const { client } = harness();
    const res = await client.slipPdf!(7);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.data.toString()).toBe('%PDF-synthetic');
    expect(recorded[0]).toMatchObject({ method: 'GET', url: '/api/scanner-agent/jobs/slip-print/7/pdf', key: 'unit-test-key' });
  });
  it('does not forward the key on a redirected PDF response', async () => {
    script = [{ status: 302, headers: { location: `${base}/unrelated` } }];
    const res = await harness().client.slipPdf!(7);
    expect(res.ok).toBe(false); expect(recorded).toHaveLength(1);
  });
  it('reports the correct task kind and agent, without a physical-job retry', async () => {
    script = [{ status: 204 }];
    await harness().client.slipPrintResult!(7, { printed: true });
    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.url).toBe('/api/scanner-agent/jobs/slip-print/7/print-result');
    expect(JSON.parse(recorded[0]!.body)).toEqual({ printed: true, agentId: 'TEST-PC' });
  });
});

describe('api client — the shape of every request', () => {
  it('does not follow a backend redirect or forward the shared key to another destination', async () => {
    script = [{ status: 302, headers: { location: `${base}/unrelated` } }, { status: 200 }];
    expect((await harness().client.poll(POLL)).ok).toBe(false);
    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.url).toBe('/api/scanner-agent/poll');
  });
  it('sends X-Scanner-Key and JSON on every call', async () => {
    const { client } = harness();
    await client.poll(POLL);
    await client.progress(9, { status: 'SCANNING' });
    await client.fail(9, { error: 'scanner_busy: escl 503' });
    await client.printResult(9, { printed: true });
    await client.result(9, { mime: 'image/jpeg', imageBase64: 'AAA' });
    expect(recorded).toHaveLength(5);
    for (const r of recorded) {
      expect(r.key).toBe('unit-test-key');
      expect(r.method).toBe('POST');
      expect(r.contentType).toContain('application/json');
    }
  });

  it('targets the documented paths', async () => {
    const { client } = harness();
    await client.poll(POLL);
    await client.progress(9, { status: 'SCANNING' });
    await client.result(9, { mime: 'image/jpeg', imageBase64: 'AAA' });
    await client.printResult(9, { printed: false, printError: 'ipp 0x0506' });
    await client.fail(9, { error: 'scan_timeout' });
    expect(recorded.map((r) => r.url)).toEqual([
      '/api/scanner-agent/poll',
      '/api/scanner-agent/jobs/9/progress',
      '/api/scanner-agent/jobs/9/result',
      '/api/scanner-agent/jobs/9/print-result',
      '/api/scanner-agent/jobs/9/fail',
    ]);
  });

  it('parses the poll payload, including job:null', async () => {
    const { client } = harness();
    const r = await client.poll(POLL);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.data.job).toBeNull();
  });

  it('parses a dispatched job', async () => {
    script = [
      {
        status: 200,
        body: '{"job":{"id":12,"customerId":34,"customerName":"架空 花子","side":"FRONT","printCopy":true}}',
      },
    ];
    const { client } = harness();
    const r = await client.poll(POLL);
    expect(r.ok && r.data.job).toMatchObject({ id: 12, customerId: 34, side: 'FRONT', printCopy: true });
  });

  it('treats a poll body that is not JSON as a protocol failure, not a crash', async () => {
    script = [{ status: 200, body: '<html>proxy error</html>' }];
    const { client } = harness();
    const r = await client.poll(POLL);
    expect(r.ok).toBe(false);
  });
});

describe('api client — retry classification', () => {
  it('retries a 5xx on poll and succeeds', async () => {
    script = [{ status: 503 }, { status: 200, body: '{"job":null}' }];
    const { client, slept } = harness();
    const r = await client.poll(POLL);
    expect(r.ok).toBe(true);
    expect(recorded).toHaveLength(2);
    expect(slept).toHaveLength(1);
  });

  it('does not retry a 400', async () => {
    script = [{ status: 400, body: '{"message":"bad"}' }];
    const { client } = harness();
    const r = await client.poll(POLL);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.retryable).toBe(false);
    expect(recorded).toHaveLength(1);
  });

  it('honours Retry-After on 429', async () => {
    script = [
      { status: 429, headers: { 'retry-after': '2' } },
      { status: 200, body: '{"job":null}' },
    ];
    const { client, slept } = harness();
    await client.poll(POLL);
    expect(slept[0]).toBe(2000);
  });

  // 🔴 WAF や nginx の 503 が `Retry-After: 3600` を付けてくることがある。
  //    言い値をそのまま守ると代理が1時間黙り、失敗ログは5分の窓で間引かれているので
  //    「黙ったこと」自体がどこにも出ない ＝ 静かに死ぬ。
  it('caps an absurd Retry-After instead of going silent for an hour', async () => {
    script = [
      { status: 503, headers: { 'retry-after': '3600' } },
      { status: 200, body: '{"job":null}' },
    ];
    const { client, slept } = harness();
    await client.poll(POLL);
    expect(slept[0]).toBe(MAX_RETRY_AFTER_MS);
    expect(slept[0]).toBeLessThan(3_600_000);
  });

  it('hands the capped value to the caller, so the poll interval is capped too', async () => {
    script = [{ status: 503, headers: { 'retry-after': '3600' } }];
    const { client } = harness();
    const r = await client.poll(POLL);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.retryAfterMs).toBe(MAX_RETRY_AFTER_MS);
  });

  it('logs when it clamps, naming both the asked and the used value', async () => {
    script = [{ status: 503, headers: { 'retry-after': '3600' } }];
    const { client, logs } = harness();
    await client.poll(POLL);
    const clamped = logs.filter((l) => l.msg === 'retry_after_clamped');
    expect(clamped.length).toBeGreaterThanOrEqual(1);
    expect(clamped[0]?.fields).toMatchObject({ askedMs: 3_600_000, usedMs: MAX_RETRY_AFTER_MS });
  });

  it('leaves a reasonable Retry-After alone and does not log a clamp', async () => {
    script = [
      { status: 429, headers: { 'retry-after': '30' } },
      { status: 200, body: '{"job":null}' },
    ];
    const { client, slept, logs } = harness();
    await client.poll(POLL);
    expect(slept[0]).toBe(30_000);
    expect(logs.some((l) => l.msg === 'retry_after_clamped')).toBe(false);
  });

  it('caps an HTTP-date Retry-After that is far in the future too', async () => {
    const farFuture = new Date(Date.now() + 3_600_000).toUTCString();
    script = [
      { status: 503, headers: { 'retry-after': farFuture } },
      { status: 200, body: '{"job":null}' },
    ];
    const { client, slept } = harness();
    await client.poll(POLL);
    expect(slept[0]).toBeLessThanOrEqual(MAX_RETRY_AFTER_MS);
  });

  it('surfaces 410 (job cancelled) as a distinct, non-retryable status', async () => {
    script = [{ status: 410, body: '{"message":"cancelled"}' }];
    const { client } = harness();
    const r = await client.result(7, { mime: 'image/jpeg', imageBase64: 'AA' });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.status).toBe(410);
      expect(r.retryable).toBe(false);
    }
  });

  it('reports late:true from the server verbatim', async () => {
    script = [{ status: 200, body: '{"late":true}' }];
    const { client } = harness();
    const r = await client.result(7, { mime: 'image/jpeg', imageBase64: 'AA' });
    expect(r.ok && r.data.late).toBe(true);
  });

  // アップロードの再試行は runner が持つ（スキャン済みの画像を捨てないため）。
  // client 側で黙って再送すると、runner の予算計算と二重になる。
  it('does NOT retry /result internally', async () => {
    script = [{ status: 500 }, { status: 200, body: '{}' }];
    const { client } = harness();
    const r = await client.result(7, { mime: 'image/jpeg', imageBase64: 'AA' });
    expect(r.ok).toBe(false);
    expect(recorded).toHaveLength(1);
  });

  it('times out instead of hanging forever', async () => {
    script = [{ status: 200, hang: true }];
    const { client } = harness();
    const r = await client.result(7, { mime: 'image/jpeg', imageBase64: 'AA' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.kind).toBe('timeout');
  });

  it('classifies a refused connection as a retryable network failure', async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const { client } = harness();
    const r = await client.poll(POLL);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.kind).toBe('network');
      expect(r.retryable).toBe(true);
    }
    server = http.createServer(() => {}); // afterEach の close 用
  });
});

describe('api client — 403 (channel closed) is logged once per 5 minutes', () => {
  it('logs the first one and swallows the rest inside the window', async () => {
    script = [{ status: 403, body: '{"message":"forbidden"}' }];
    let t = 0;
    const { client, logs } = harness({ now: () => t });
    await client.poll(POLL);
    await client.poll(POLL);
    await client.poll(POLL);
    expect(logs.filter((l) => l.msg === 'agent_channel_forbidden')).toHaveLength(1);

    t = 5 * 60 * 1000 + 1;
    await client.poll(POLL);
    expect(logs.filter((l) => l.msg === 'agent_channel_forbidden')).toHaveLength(2);
  });

  it('does not retry a 403', async () => {
    script = [{ status: 403 }];
    const { client } = harness();
    const r = await client.poll(POLL);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.retryable).toBe(false);
    expect(recorded).toHaveLength(1);
  });

  it('never puts the shared key into a log message', async () => {
    script = [{ status: 403 }];
    const { client, logs } = harness();
    await client.poll(POLL);
    expect(JSON.stringify(logs)).not.toContain('unit-test-key');
  });
});

/**
 * 長ポーリング（サーバーは仕事が無いとき最大 25 秒抱える）。
 *
 * 🔴 poll だけ待ちを長くしないと、**空振りのたびに代理が自分で接続を切る** ——
 * timeout → 3 回の再試行 → 巡回のバックオフへ落ち、速くするための仕掛けが
 * そのまま「サーバーが落ちている」ように見える。
 */
describe('api client — long polling', () => {
  it('waits longer than the server holds the request (25s)', () => {
    expect(POLL_TIMEOUT_MS).toBeGreaterThan(25_000);
  });

  it('uses the long timeout even when HTTP_TIMEOUT_MS is short', () => {
    expect(pollTimeoutMs(10_000)).toBe(POLL_TIMEOUT_MS);
  });

  it('respects an HTTP_TIMEOUT_MS that is already longer (slow lines)', () => {
    expect(pollTimeoutMs(POLL_TIMEOUT_MS + 5_000)).toBe(POLL_TIMEOUT_MS + 5_000);
  });

  it('does not abort a poll the server is holding, while other calls still time out', async () => {
    // HTTP_TIMEOUT_MS は 400ms（cfg()）。サーバーは 1.2 秒抱える。
    script = [{ status: 200, body: '{"job":null}', delayMs: 1200 }];
    const { client } = harness();

    const poll = await client.poll(POLL);
    expect(poll.ok).toBe(true);
    if (poll.ok) expect(poll.data.job).toBeNull();

    // 対照: 同じ遅さでも progress は既定の待ちのままなので落ちる
    //（poll だけを伸ばしていることの証明。全部伸ばすと job の中断検知が鈍る）
    const progress = await client.progress(9, { status: 'SCANNING' });
    expect(progress.ok).toBe(false);
    if (!progress.ok) expect(progress.kind).toBe('timeout');
  });
});
