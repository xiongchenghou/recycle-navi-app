import { describe, expect, it, vi } from 'vitest';
import { createSaleSender, type Draft } from './saleSend';
import type { SyncResult } from './saleLedger';

const ok: SyncResult = {
  counts: { accepted: 2, unchanged: 1, changed: 0, added: 1, suspectDeleted: 0, ignoredBlank: 0 },
  rejected: [], groups: [], review: [],
} as unknown as SyncResult;

const draft = (): Draft => ({
  body: { workbookId: 'B1', deviceId: 'D', sheetName: '売鉄記録', scope: { from: '2026-11-01', to: '2026-12-08' }, rows: [{ clientId: 'r1', excelRow: 5 } as any, { clientId: 'r2', excelRow: 6 } as any] },
  rowOf: [['r1', 5], ['r2', 6]],
});

function harness(sync: (b: any) => Promise<SyncResult>) {
  const mem = new Map<string, unknown>();
  let n = 0;
  const sent: any[] = [];
  const s = createSaleSender({
    sync: (b) => { sent.push(b); return sync(b); },
    newId: () => `S${++n}`,
    load: (k, f) => (mem.has(k) ? (mem.get(k) as any) : f),
    save: (k, v) => { if (v === undefined) mem.delete(k); else mem.set(k, v); },
    sleep: async () => undefined,
    now: () => new Date('2026-12-08T05:05:00Z'),
  });
  return { s, sent, mem };
}
const err = (status: number) => Object.assign(new Error('x'), { status });

describe('売鉄を送る', () => {
  it('送れたら要約を返し、前回（時刻・行数）を本ごとに残し、待ちを消す', async () => {
    const { s, sent } = harness(async () => ok);
    const out = await s.send(draft());
    expect(out.kind).toBe('done');
    expect(sent[0].snapshotId).toBe('S1');
    expect(s.last('B1')).toEqual({ at: '2026-12-08T05:05:00.000Z', rows: 2 });
    expect(s.pending()).toBeNull();
  });

  it('網が切れたら待ちを残し、送り直しは同じ snapshotId・同じ中身', async () => {
    let fail = true;
    const { s, sent } = harness(async () => { if (fail) throw new TypeError('Failed to fetch'); return ok; });
    expect((await s.send(draft())).kind).toBe('net');
    expect(s.pending()?.body.snapshotId).toBe('S1');
    fail = false;
    const out = await s.resend();
    expect(out?.kind).toBe('done');
    expect(sent.map((b) => b.snapshotId)).toEqual(['S1', 'S1']);
    expect(sent[1]).toEqual(sent[0]);
  });

  it('401 はログイン待ち・待ちを残す（ログイン後に同じ ID で）', async () => {
    const { s } = harness(async () => { throw err(401); });
    expect((await s.send(draft())).kind).toBe('login');
    expect(s.pending()?.body.snapshotId).toBe('S1');
  });

  it('409 は待って自動でもう一度（同じ ID）・通れば done', async () => {
    let k = 0;
    const onBusy = vi.fn();
    const { s, sent } = harness(async () => { if (k++ < 2) throw err(409); return ok; });
    const out = await s.send(draft(), onBusy);
    expect(out.kind).toBe('done');
    expect(onBusy).toHaveBeenCalledTimes(2);
    expect(new Set(sent.map((b) => b.snapshotId))).toEqual(new Set(['S1']));
  });

  it('409 が続けば busy で止まり、待ちは残す', async () => {
    const { s, sent } = harness(async () => { throw err(409); });
    expect((await s.send(draft())).kind).toBe('busy');
    expect(sent.length).toBe(3);
    expect(s.pending()).not.toBeNull();
  });

  it('400 は送り直さない（待ちを消す）・後端の言葉を出す', async () => {
    const { s } = harness(async () => { throw Object.assign(err(400), { message: 'snapshotId がありません' }); });
    const out = await s.send(draft());
    expect(out).toMatchObject({ kind: 'bad', message: 'snapshotId がありません' });
    expect(s.pending()).toBeNull();
  });

  it('もう一度押す（新しく読んだ）ときは新しい ID・古い待ちは捨てる', async () => {
    let fail = true;
    const { s, sent } = harness(async () => { if (fail) throw new TypeError('x'); return ok; });
    await s.send(draft());
    fail = false;
    await s.send(draft());
    expect(sent.map((b) => b.snapshotId)).toEqual(['S1', 'S2']);
    expect(s.pending()).toBeNull();
  });

  it('待ちが無いときの送り直しは何もしない', async () => {
    const { s, sent } = harness(async () => ok);
    expect(await s.resend()).toBeNull();
    expect(sent.length).toBe(0);
  });

  it('要約の「行へ」は保存した行番号を使う（送り直しでも）', async () => {
    const res = { ...ok, review: [{ clientId: 'r2', reason: 'IDENTITY_CHANGED' }] } as SyncResult;
    let fail = true;
    const { s } = harness(async () => { if (fail) throw new TypeError('x'); return res; });
    await s.send(draft());
    fail = false;
    const out = await s.resend();
    expect(out?.kind === 'done' && out.summary.review[0].excelRow).toBe(6);
  });
});
