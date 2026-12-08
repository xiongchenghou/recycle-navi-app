import { describe, expect, it, vi } from 'vitest';
import { createApi } from './api';
import { MemoryBook } from './book';
import { createReach } from './reach';
import { resync } from './sync';

/** ④ 断網でも「接続中」のまま（2026-11-17 大王指摘）。
 *  原因: 表示は「未同期を送った結果」だけで決めていた。未同期が 0 件だと 1 本も送らないので、
 *  後端が止まっていても resync は offline:false を返し、そのまま「接続中」と言い続けた。 */

const down = vi.fn(async () => new Response('api unreachable', { status: 502 }));
const gone = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
const up = vi.fn(async () => new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }));

describe('つながっているかは「後端から返事が来たか」で決める', () => {
  it('🔴 未同期 0 件だと resync は何も送らず offline:false（＝これだけでは判断できない）', async () => {
    const api = createApi('http://h/api', () => 'T', down as unknown as typeof fetch);
    const r = await resync(new MemoryBook(), api, () => 'id');
    expect(r.offline).toBe(false);
    expect(down).not.toHaveBeenCalled();
  });

  it('🔴 未同期 0 件でも、確かめ（ping）で後端が 502 なら「離線」', async () => {
    const seen: boolean[] = [];
    const reach = createReach((ok) => seen.push(ok));
    const api = createApi('http://h/api', () => 'T', down as unknown as typeof fetch, reach.report);
    await resync(new MemoryBook(), api, () => 'id');
    expect(await api.ping()).toBe(false);
    expect(reach.ok).toBe(false);
    expect(seen).toEqual([false]);
  });

  it('網そのものが無い（fetch が投げる）も「離線」', async () => {
    const reach = createReach(() => {});
    const api = createApi('http://h/api', () => 'T', gone as unknown as typeof fetch, reach.report);
    expect(await api.ping()).toBe(false);
    expect(reach.ok).toBe(false);
  });

  it('後端が返事をすれば 401・403・404 でも「つながっている」（ping は 401 でログインし直しにしない）', async () => {
    for (const s of [200, 401, 403, 404, 409, 500]) {
      const reach = createReach(() => {});
      const f = vi.fn(async () => new Response('{}', { status: s }));
      const api = createApi('http://h/api', () => 'T', f as unknown as typeof fetch, reach.report);
      expect(await api.ping()).toBe(true);
      expect(reach.ok).toBe(true);
    }
  });

  it('ふだんの通信の結果も拾う（失敗の 502 → 離線、次に成功 → 接続中）', async () => {
    const seen: boolean[] = [];
    const reach = createReach((ok) => seen.push(ok));
    let f: typeof fetch = down as unknown as typeof fetch;
    const api = createApi('http://h/api', () => 'T', ((...a: Parameters<typeof fetch>) => f(...a)) as typeof fetch, reach.report);
    await expect(api.products()).rejects.toMatchObject({ status: 502 });
    f = up as unknown as typeof fetch;
    await api.products();
    expect(seen).toEqual([false, true]);
  });

  it('同じ状態が続くあいだは知らせない（表示がちらつかない）', async () => {
    const seen: boolean[] = [];
    const reach = createReach((ok) => seen.push(ok));
    reach.report(true); reach.report(true); reach.report(false); reach.report(false); reach.report(true);
    expect(seen).toEqual([true, false, true]);
  });

  it('自分で取り消した通信（秤の待ちを止めた）は「離線」にしない', async () => {
    const reach = createReach(() => {});
    const ac = new AbortController();
    const f = vi.fn(async (_u: string, init?: RequestInit) => {
      ac.abort();
      throw Object.assign(new Error('aborted'), { name: 'AbortError', signal: init?.signal });
    });
    const api = createApi('http://h/api', () => 'T', f as unknown as typeof fetch, reach.report);
    await expect(api.scaleStatus(ac.signal)).rejects.toThrow();
    expect(reach.ok).toBe(undefined);
  });
});
