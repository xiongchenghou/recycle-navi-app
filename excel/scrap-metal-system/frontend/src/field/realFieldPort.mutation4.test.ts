/**
 * 変異検査で見つかった抜け（第 4 弾・11-18）。realFieldPort の境目（再試行の判定・姿の再利用・戻し／採用・PC 発・
 * 戻し後の未取り込み数・自分の書き込み直後の姿・つながりの回復・要求の時計）を偽の後端の上で固定する。
 */
import { describe, expect, it } from 'vitest';
import type { FieldSnapshot } from '../utils/fieldSharedWorkSnapshot';
import type { FieldRow } from './fieldModel';
import type { FieldPortEvent } from './fieldPort';
import { createRealFieldRuntime, reusable, toFieldPortError } from './realFieldPort';
import { createFakeFieldBackend, FAKE_FIELD_API } from './realFieldPortFakeBackend';

const stillTimers = { setTimeout: (() => 0) as unknown as typeof setTimeout, clearTimeout: (() => undefined) as typeof clearTimeout };
const stillIntervals = { setInterval: (() => 0) as unknown as typeof setInterval, clearInterval: (() => undefined) as typeof clearInterval };
const NOW = Date.parse('2026-10-18T01:23:00Z');

async function setup(opts: { fetchWrap?: (f: typeof fetch) => typeof fetch; timers?: typeof stillTimers } = {}) {
  const backend = createFakeFieldBackend({ now: () => NOW });
  const fetchImpl = opts.fetchWrap ? opts.fetchWrap(backend.fetchImpl) : backend.fetchImpl;
  const rt = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl, timers: opts.timers ?? stillTimers, intervals: stillIntervals, now: () => NOW });
  await rt.pair(backend.pairingCode);
  return { backend, rt, port: rt.port };
}

const row = (over: Partial<FieldRow> = {}): FieldRow => ({
  key: 'tmp-1', readingId: null, lineId: null, productId: '101', productName: 'アルミ', gross: '120', tare: '0', dustRate: '0', deduction: '0', ...over,
});

describe('再試行の判定・姿の再利用', () => {
  it('混雑（BUSY）は待てば通る失敗', () => {
    expect(toFieldPortError({ code: 'FIELD_BUSY' }).retryable).toBe(true);
    expect(toFieldPortError({ code: 'FIELD_PLATE_INVALID' }).retryable).toBe(false);
  });
  it('seq が同じでも epoch が違えば前の姿を使わない', () => {
    const view = { atCursor: { epoch: 1, seq: 2 }, kernel: { result: { state: { lifecycle: 'open' }, leases: [] } } } as unknown as FieldSnapshot;
    expect(reusable(view, { epoch: 1, seq: 2, lifecycle: 'open' } as never, 0)).toBe(true);
    expect(reusable(view, { epoch: 2, seq: 2, lifecycle: 'open' } as never, 0)).toBe(false);
  });
});

describe('戻し・採用・PC 発', () => {
  it('戻された来場で直したら「もう一度送信」の印が付く（直す前は付かない）', async () => {
    const { port, backend } = await setup();
    const sent = await port.send(await port.saveRow(await port.createWork('1234'), row()));
    backend.returnWork(sent.workId!);
    await port.pollNow();
    const back = (await port.openTabs())[0];
    expect(back).toMatchObject({ status: 'back', dirtySinceSend: false });
    const fixed = await port.saveRow(back, { ...back.rows[0], gross: '118' });
    expect(fixed).toMatchObject({ status: 'back', dirtySinceSend: true });
  });
  it('戻しが開いていても内場が採用した来場は採用済み（戻りにしない）', async () => {
    const { port, backend } = await setup();
    const sent = await port.send(await port.saveRow(await port.createWork('1234'), row()));
    backend.returnWork(sent.workId!);
    backend.coreLock(sent.workId!);
    await port.pollNow();
    expect((await port.openTabs())[0].status).toBe('lock');
  });
  it('内場が「外場へ回す」で作った来場は fromOffice', async () => {
    const { port, backend } = await setup();
    const tab = await port.createWork('1234');
    backend.setOrigin(tab.workId!, 'PC');
    await port.pollNow();
    expect((await port.openTabs())[0].fromOffice).toBe(true);
  });
});

describe('強制印刷の「伝票に入っていない N か所」', () => {
  it('PC が古い epoch で止まっていたら、新しい epoch の直しは入っていない', async () => {
    const { port, backend } = await setup();
    const events: FieldPortEvent[] = [];
    const off = port.subscribe((e) => events.push(e), () => undefined);
    const sent = await port.send(await port.saveRow(await port.createWork('74'), row()));
    backend.returnWork(sent.workId!);
    await port.pollNow();
    const tab = (await port.openTabs())[0];
    await port.saveRow(tab, { ...tab.rows[0], gross: '118' });
    const at = backend.cursorOf(sent.workId!);
    backend.printWork(sent.workId!, 100630, { epoch: at.epoch - 1, seq: at.seq + 100 });
    await port.pollNow();
    expect(events).toContainEqual(expect.objectContaining({ kind: 'printed', workId: sent.workId, forced: true, unsent: 1 }));
    off();
  });
});

describe('自分の書き込み直後の姿', () => {
  it('一覧が書く前の版のままでも、自分が書いた行は消えない（手元の新しい姿を使う）', async () => {
    let stale: string | null = null;
    let replay = false;
    const wrap = (f: typeof fetch): typeof fetch => (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes('shared-work/list')) {
        if (replay && stale !== null) return new Response(stale, { status: 200, headers: { 'content-type': 'application/json' } });
        const res = await f(input, init);
        stale = await res.clone().text();
        return res;
      }
      return f(input, init);
    }) as typeof fetch;
    const { port } = await setup({ fetchWrap: wrap });
    const tab = await port.createWork('1234');
    await port.openTabs();
    replay = true;
    const saved = await port.saveRow(tab, row());
    expect(saved.rows).toHaveLength(1);
    expect((await port.openTabs())[0].rows).toHaveLength(1);
  });
});

describe('つながり・要求の時計', () => {
  it('読めなかった後に読めたら「つながった」を出す', async () => {
    const { port, backend } = await setup();
    const onlines: boolean[] = [];
    const off = port.subscribe(() => undefined, (o) => onlines.push(o));
    backend.setOffline(true);
    await port.pollNow();
    backend.setOffline(false);
    await port.pollNow();
    expect(onlines.at(-1)).toBe(true);
    expect(onlines).toContain(false);
    off();
  });
  it('要求が終わったら打ち切りの時計を止める', async () => {
    let n = 0;
    const cleared: number[] = [];
    const timers = {
      setTimeout: (() => ++n) as unknown as typeof setTimeout,
      clearTimeout: ((id: number) => { cleared.push(id); }) as unknown as typeof clearTimeout,
    };
    const { port } = await setup({ timers });
    await port.createWork('1234');
    expect(cleared.length).toBeGreaterThan(0);
  });
});
