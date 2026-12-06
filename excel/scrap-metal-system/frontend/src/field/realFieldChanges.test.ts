import { describe, expect, it } from 'vitest';
import type { FieldRow } from './fieldModel';
import type { FieldPortEvent } from './fieldPort';
import { createRealFieldRuntime } from './realFieldPort';
import { createFieldChangesClient, FieldChangesError } from './realFieldChanges';
import { createFakeFieldBackend, FAKE_FIELD_API } from './realFieldPortFakeBackend';

// 11-09 外場実時同期 ①: 平板は 3 秒ごとの巡回ではなく、後端の変化待ちが起きた瞬間に読む
const stillTimers = { setTimeout: (() => 0) as unknown as typeof setTimeout, clearTimeout: (() => undefined) as typeof clearTimeout };
const NOW = Date.parse('2026-11-09T01:23:00Z');
const row = (over: Partial<FieldRow> = {}): FieldRow => ({
  key: 'tmp-1', readingId: null, lineId: null, productId: '101', productName: 'アルミ', gross: '120', tare: '0', dustRate: '0', deduction: '0', ...over,
});
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 0)); };

function liveIntervals() {
  const live = new Set<number>();
  let id = 0;
  return {
    live,
    intervals: {
      setInterval: (() => { live.add(++id); return id; }) as unknown as typeof setInterval,
      clearInterval: ((h: number) => { live.delete(h); }) as unknown as typeof clearInterval,
    },
  };
}

async function setup(waitOpen: boolean) {
  const backend = createFakeFieldBackend({ now: () => NOW });
  if (waitOpen) backend.waitEnabled();
  const { live, intervals } = liveIntervals();
  const rt = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl: backend.fetchImpl, timers: stillTimers, intervals, now: () => NOW });
  await rt.pair(backend.pairingCode);
  const events: FieldPortEvent[] = [];
  const off = rt.port.subscribe((e) => events.push(e), () => undefined);
  const lastTab = (vehicleNo: string) =>
    events.filter((e): e is Extract<FieldPortEvent, { kind: 'tabs' }> => e.kind === 'tabs').at(-1)?.tabs.find((t) => t.vehicleNo === vehicleNo);
  return { backend, port: rt.port, live, events, off, lastTab };
}

describe('外場の変化待ち（/field-agent/shared-work/wait）', () => {
  it('🔴 内場が直したら、巡回を回さなくても外場がすぐ読み直して映す', async () => {
    const { backend, port, live, off, lastTab } = await setup(true);
    const tab = await port.saveRow(await port.createWork('5678'), row({ gross: '900' }));
    await settle();
    expect(live.size).toBe(0);                    // 待ちが答えた＝巡回は止めた
    expect(backend.waitingCount()).toBe(1);       // 次の変化を待っている
    backend.officeCorrects(tab.workId!, tab.rows[0].lineId!, tab.rows[0].readingId!, { weight: '950' });
    await settle();
    expect(lastTab('5678')?.rows[0].gross).toBe('950');
    off();
    await settle();
    expect(backend.waitingCount()).toBe(0);       // 最後の購読が外れたら待ちも止める
  });

  it('後端に口が無い（404・未配布）なら今までどおり巡回で読む', async () => {
    const { backend, live, off } = await setup(false);
    await settle();
    expect(live.size).toBe(1);
    expect(backend.waitingCount()).toBe(0);
    off();
    expect(live.size).toBe(0);
  });

  it('🔴 書いている最中に起きた合図は捨てない（書き終えたら 1 回読む）', async () => {
    const { backend, port, events, off } = await setup(true);
    const tab = await port.saveRow(await port.createWork('77'), row({ gross: '100' }));
    await settle();
    const before = events.filter((e) => e.kind === 'tabs').length;
    // 外場の書き込みが走っている間に内場が直す: 起きた輪は読めない（writing>0）→ 書き終えたら読む
    const saving = port.saveRow(tab, { ...tab.rows[0], tare: '10' });
    backend.officeHolds(tab.workId!, tab.rows[0].lineId!);
    await saving;
    await settle();
    expect(events.filter((e) => e.kind === 'tabs').length).toBeGreaterThan(before);
    off();
  });
});

describe('🔴 外場は待ちのたびに前端の版を名乗る（X-App-Version・11-13 DT3 が配布 9 回を取り残し、外から見えなかった）', () => {
  it('本物の配線（createRealFieldRuntime）: 待ちの要求に __APP_VERSION__ が載る・後端の白名单の形', async () => {
    const backend = createFakeFieldBackend({ now: () => NOW });
    backend.waitEnabled();
    const seen: Array<string | null> = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/field-agent/shared-work/wait')) seen.push(new Headers(init?.headers).get('X-App-Version'));
      return backend.fetchImpl(input, init);
    }) as typeof fetch;
    const { intervals } = liveIntervals();
    const rt = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl, timers: stillTimers, intervals, now: () => NOW });
    await rt.pair(backend.pairingCode);
    const off = rt.port.subscribe(() => undefined, () => undefined);
    await settle();
    off();
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((v) => v === __APP_VERSION__)).toBe(true);
    // 後端 CounterUxEventService.isMachineWord と同じ形（外れると後端は黙って覚えない）
    expect(__APP_VERSION__).toMatch(/^[a-z][a-z0-9_.:-]{0,47}$/);
    expect(__APP_VERSION__).not.toMatch(/[0-9]{5,}/);
  });
  it('版を渡さなければ名乗らない（頭を付けない）', async () => {
    let headers: Headers | null = null;
    const fetchImpl = (async (_i: RequestInfo | URL, init?: RequestInit) => {
      headers = new Headers(init?.headers);
      return new Response(JSON.stringify({ token: 'b:1' }), { status: 200 });
    }) as typeof fetch;
    await createFieldChangesClient({ apiBaseUrl: FAKE_FIELD_API, fetchImpl, receipt: () => ({ credential: 'field1.x' }) })
      .wait(null, new AbortController().signal);
    expect(headers!.has('X-App-Version')).toBe(false);
    await createFieldChangesClient({ apiBaseUrl: FAKE_FIELD_API, fetchImpl, receipt: () => ({ credential: 'field1.x' }), appVersion: 'b2026-11-13.1012.g31f6-2c4' })
      .wait(null, new AbortController().signal);
    expect(headers!.get('X-App-Version')).toBe('b2026-11-13.1012.g31f6-2c4');
  });
});

describe('createFieldChangesClient', () => {
  const fetchOf = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
  const receipt = () => ({ credential: 'field1.x' });
  const signal = new AbortController().signal;
  it('changes を読む（無い・形の違うものは「分からない」）', async () => {
    const ok = createFieldChangesClient({ apiBaseUrl: FAKE_FIELD_API, fetchImpl: fetchOf(200, { token: 'b:3', changes: ['w1'] }), receipt });
    await expect(ok.wait(null, signal)).resolves.toEqual({ token: 'b:3', changes: ['w1'] });
    const none = createFieldChangesClient({ apiBaseUrl: FAKE_FIELD_API, fetchImpl: fetchOf(200, { token: 'b:3', changes: [1] }), receipt });
    await expect(none.wait(null, signal)).resolves.toEqual({ token: 'b:3' });
  });
  it('404・未配対・token の無い答えは FieldChangesError', async () => {
    await expect(createFieldChangesClient({ apiBaseUrl: FAKE_FIELD_API, fetchImpl: fetchOf(404, {}), receipt }).wait(null, signal))
      .rejects.toMatchObject({ status: 404 });
    await expect(createFieldChangesClient({ apiBaseUrl: FAKE_FIELD_API, fetchImpl: fetchOf(200, {}), receipt: () => null }).wait(null, signal))
      .rejects.toBeInstanceOf(FieldChangesError);
    await expect(createFieldChangesClient({ apiBaseUrl: FAKE_FIELD_API, fetchImpl: fetchOf(200, { token: '' }), receipt }).wait(null, signal))
      .rejects.toMatchObject({ status: -1 });
  });
});

describe('startFieldChangeLoop', () => {
  it('🔴 隠れている間に起きた合図は、見えるようになったら最初に 1 回読む（進めた番号で黙って待ち直さない）', async () => {
    const { startFieldChangeLoop } = await import('./realFieldChanges');
    let visible = true;
    let reads = 0;
    const replies: Array<(r: { token: string }) => void> = [];
    const client = { wait: (_after: string | null, signal: AbortSignal) => new Promise<{ token: string }>((resolve, reject) => {
      replies.push(resolve);
      signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
    }) };
    const sleeps: Array<() => void> = [];
    const timers = { setTimeout: ((f: () => void) => { sleeps.push(f); return sleeps.length; }) as unknown as typeof setTimeout, clearTimeout: (() => undefined) as typeof clearTimeout };
    const stop = startFieldChangeLoop({
      client, poll: async () => { if (visible) reads++; }, readable: () => visible,
      fallback: { start: () => undefined, stop: () => undefined }, retryMs: 3000, timers,
    });
    await settle();
    replies.shift()!({ token: 'b:1' });   // 初回
    await settle();
    expect(reads).toBe(1);
    visible = false;
    replies.shift()!({ token: 'b:2' });   // 隠れている間に内場が直した
    await settle();
    expect(reads).toBe(1);                // 隠れている間は読まない
    visible = true;
    sleeps.splice(0).forEach((f) => f()); // 様子見の時計が回る
    await settle();
    expect(reads).toBe(2);                // 見えたらまず読む
    stop();
  });

  describe('🔴 一度答えた後に失敗した（A 査読 F2・F3・F6）', () => {
    async function failingAfterAnswer() {
      const { startFieldChangeLoop } = await import('./realFieldChanges');
      const calls: Array<string | null> = [];
      const pending: Array<{ resolve: (r: { token: string }) => void; reject: (e: unknown) => void }> = [];
      const client = { wait: (after: string | null) => new Promise<{ token: string }>((resolve, reject) => { calls.push(after); pending.push({ resolve, reject }); }) };
      const sleeps: Array<{ ms: number; run: () => void }> = [];
      const timers = { setTimeout: ((f: () => void, ms: number) => { sleeps.push({ ms, run: f }); return sleeps.length; }) as unknown as typeof setTimeout, clearTimeout: (() => undefined) as typeof clearTimeout };
      const fallback = { on: true, start() { this.on = true; }, stop() { this.on = false; } };
      const stop = startFieldChangeLoop({ client, poll: async () => undefined, readable: () => true, fallback, retryMs: 3000, timers });
      await settle();
      pending.shift()!.resolve({ token: 'b:7' });   // 正常に答えた＝巡回を止める
      await settle();
      expect(fallback.on).toBe(false);
      expect(calls).toEqual([null, 'b:7']);
      pending.shift()!.reject(new FieldChangesError(503));   // その次の待ちが網・後端の都合で失敗
      await settle();
      return { calls, sleeps, fallback, stop, pending };
    }

    it('F2: 3 秒ごとの巡回へ戻る（待ちが死んでも巡回より遅くならない）', async () => {
      const { fallback, stop } = await failingAfterAnswer();
      expect(fallback.on).toBe(true);
      stop();
    });

    it('F2: 答えた後に後端が旧版へ戻された（404）ときも 3 秒ごとの巡回へ戻る（戻さないと再読み込みまで更新されない）', async () => {
      const { startFieldChangeLoop } = await import('./realFieldChanges');
      const pending: Array<{ resolve: (r: { token: string }) => void; reject: (e: unknown) => void }> = [];
      const client = { wait: () => new Promise<{ token: string }>((resolve, reject) => { pending.push({ resolve, reject }); }) };
      const timers = { setTimeout: (() => 0) as unknown as typeof setTimeout, clearTimeout: (() => undefined) as typeof clearTimeout };
      const fallback = { on: true, start() { this.on = true; }, stop() { this.on = false; } };
      const stop = startFieldChangeLoop({ client, poll: async () => undefined, readable: () => true, fallback, retryMs: 3000, timers });
      await settle();
      pending.shift()!.resolve({ token: 'b:7' });
      await settle();
      expect(fallback.on).toBe(false);
      pending.shift()!.reject(new FieldChangesError(404));   // rollback で待ちの口が無くなった
      await settle();
      expect(fallback.on).toBe(true);
      stop();
    });

    it('F3: 失敗した直後に待ちを打ち直さない（1 巡回ぶん 3 秒待つ・熱いループにしない）', async () => {
      const { calls, sleeps, stop } = await failingAfterAnswer();
      expect(calls).toHaveLength(2);
      expect(sleeps.map((s) => s.ms)).toEqual([3000]);
      await settle();
      expect(calls).toHaveLength(2);   // 時計が回るまで打たない
      sleeps.shift()!.run();
      await settle();
      expect(calls).toHaveLength(3);
      stop();
    });

    it('F6: 失敗の後は古い番号を捨てて最初から待つ（後端が入れ替わった番号で取りこぼさない）', async () => {
      const { calls, sleeps, stop, pending, fallback } = await failingAfterAnswer();
      sleeps.shift()!.run();
      await settle();
      expect(calls.at(-1)).toBeNull();
      pending.shift()!.resolve({ token: 'c:1' });   // 待ちがまた答えたら巡回を止める
      await settle();
      expect(fallback.on).toBe(false);
      expect(calls.at(-1)).toBe('c:1');
      stop();
    });
  });
});
