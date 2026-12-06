// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import client from './client';
import { getPcTraceSettings, sendPcTrace } from './pcTrace';

const batch = { appVersion: 'v', browserId: 'b', events: [] };

describe('sendPcTrace', () => {
  beforeEach(() => {
    const values = new Map<string, string>([['auth_token', 'TKN']]);
    vi.stubGlobal('localStorage', { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v) });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keepalive=true で fetch に keepalive と Bearer を付ける', async () => {
    const f = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', f);
    await sendPcTrace(batch, true);
    const [url, init] = f.mock.calls[0];
    expect(String(url)).toMatch(/\/pc-trace\/events$/);
    expect(init.keepalive).toBe(true);
    expect(init.headers.Authorization).toBe('Bearer TKN');
    expect(init.method).toBe('POST');
  });

  it('401 でも投げるだけで、axios の共通 401 処理（ログインへ戻す）を呼ばない', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 401 }));
    const handlers = (client.interceptors.response as unknown as { handlers: Array<{ rejected?: (e: unknown) => unknown } | null> }).handlers;
    const spies = handlers.filter(Boolean).map((h) => vi.spyOn(h!, 'rejected' as never));
    await expect(sendPcTrace(batch, false)).rejects.toThrow(/401/);
    expect(localStorage.getItem('auth_token')).toBe('TKN');
    spies.forEach((s) => expect(s).not.toHaveBeenCalled());
  });

  it('keepalive でない送信は 8 秒で打ち切る（止まった要求が最後の keepalive を塞がない）', async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal('fetch', vi.fn((_u: string, init: RequestInit) => new Promise((_res, rej) => {
        init.signal?.addEventListener('abort', () => rej(new Error('aborted')));
      })));
      const p = sendPcTrace(batch, false);
      const caught = p.catch((e: Error) => e.message);
      await vi.advanceTimersByTimeAsync(8100);
      expect(await caught).toBe('aborted');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('getPcTraceSettings', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('enabled を返し、失敗は投げる', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ enabled: false, retentionDays: 90 }) }));
    expect(await getPcTraceSettings()).toEqual({ enabled: false });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500 }));
    await expect(getPcTraceSettings()).rejects.toThrow();
  });
});
