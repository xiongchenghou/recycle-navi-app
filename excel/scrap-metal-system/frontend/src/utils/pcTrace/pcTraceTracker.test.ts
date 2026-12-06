import { describe, expect, it, vi } from 'vitest';
import { createPcTraceTracker, MAX_QUEUE } from './pcTraceTracker';
import type { PcTraceBatch } from './pcTraceTypes';

function make(opts: { send?: (b: PcTraceBatch, k: boolean) => Promise<void> } = {}) {
  let t = 1_000_000;
  let n = 0;
  const sent: { batch: PcTraceBatch; keepalive: boolean }[] = [];
  const send = opts.send ?? (async (batch, keepalive) => { sent.push({ batch, keepalive }); });
  const tr = createPcTraceTracker({
    version: 'v1', browserId: 'b1', send,
    now: () => t, uid: () => `uid-${++n}`,
  });
  return { tr, sent, tick: (ms: number) => { t += ms; } };
}
const events = (s: { batch: PcTraceBatch }[]) => s.flatMap((x) => x.batch.events);

describe('pcTraceTracker', () => {
  it('fieldBlur で前後の値・滞在・打鍵数を 1 件にまとめる', async () => {
    const { tr, sent, tick } = make();
    tr.startTrace({ pcTabKey: 'A', isTest: false });
    tr.fieldFocus('unitPrice', '100');
    tr.fieldKey('key'); tr.fieldKey('key'); tr.fieldKey('key'); tr.fieldKey('backspace');
    tick(10);
    tr.fieldBlur('120');
    await tr.flush();
    const f = events(sent).filter((e) => e.type === 'FIELD');
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ field: 'unitPrice', valueBefore: '100', valueAfter: '120', dwellMs: 10, meta: { keys: 3, backspaces: 1 } });
  });

  it('値が変わらず打鍵も無ければ FIELD を出さない', async () => {
    const { tr, sent } = make();
    tr.startTrace({ pcTabKey: 'A', isTest: false });
    tr.fieldFocus('memo', 'x'); tr.fieldBlur('x');
    await tr.flush();
    expect(events(sent).filter((e) => e.type === 'FIELD')).toHaveLength(0);
  });

  it('password / pin / one-time-code の欄は何も出さない（長さも）', async () => {
    const { tr, sent } = make();
    tr.startTrace({ pcTabKey: 'A', isTest: false });
    tr.fieldFocus('operatorPin', ''); tr.fieldKey('key'); tr.fieldBlur('1234');
    tr.fieldFocus('memo', '', { type: 'password' }); tr.fieldKey('key'); tr.fieldBlur('abc');
    tr.fieldFocus('x', '', { autocomplete: 'one-time-code' }); tr.fieldBlur('999');
    tr.record({ type: 'FIELD', field: 'pin', valueAfter: '1234' });
    await tr.flush();
    expect(events(sent).filter((e) => e.type === 'FIELD')).toHaveLength(0);
    expect(JSON.stringify(events(sent))).not.toContain('1234');
  });

  it('valueSource OCR の欄は値を持たない', async () => {
    const { tr, sent } = make();
    tr.startTrace({ pcTabKey: 'A', isTest: false });
    tr.fieldFocus('name', ''); tr.fieldBlur('山田', 'OCR');
    await tr.flush();
    const f = events(sent).find((e) => e.type === 'FIELD')!;
    expect(f.valueAfter).toBeUndefined();
    expect(f.valueBefore).toBeUndefined();
    expect(f.valueSource).toBe('OCR');
  });

  it('送信失敗は 1 回だけ戻し、2 回目で捨てる。例外を外へ投げない', async () => {
    const send = vi.fn().mockRejectedValue(new Error('down'));
    const { tr } = make({ send });
    tr.startTrace({ pcTabKey: 'A', isTest: false });
    const before = tr.pending();
    expect(before).toBeGreaterThan(0);
    await expect(tr.flush()).resolves.toBeUndefined();
    expect(tr.pending()).toBe(before);
    await expect(tr.flush()).resolves.toBeUndefined();
    expect(tr.pending()).toBe(0);
  });

  it('キューは 2000 件で古い方から捨てる', async () => {
    const { tr, sent } = make();
    tr.startTrace({ pcTabKey: 'A', isTest: false });
    for (let i = 0; i < 2100; i++) tr.record({ type: 'CLICK', target: `t${i}` });
    // 200 件目で自動 flush が走らないよう、pending は上限で頭打ち
    expect(tr.pending()).toBeLessThanOrEqual(2000);
    await tr.flush();
    const clicks = events(sent).filter((e) => e.type === 'CLICK');
    expect(clicks[clicks.length - 1].target).toBe('t2099');
    expect(clicks[0].target).not.toBe('t0');
  });

  it('keepalive の flush は 1 回の body が 60KB を超えないよう分割する', async () => {
    const { tr, sent } = make();
    tr.startTrace({ pcTabKey: 'A', isTest: false });
    const big = 'あ'.repeat(600); // 1800 バイト
    for (let i = 0; i < 150; i++) tr.record({ type: 'FIELD', field: 'f', valueAfter: big });
    await tr.flush(true);
    expect(sent.length).toBeGreaterThan(1);
    for (const s of sent) {
      expect(s.keepalive).toBe(true);
      expect(new TextEncoder().encode(JSON.stringify(s.batch)).length).toBeLessThanOrEqual(60 * 1024);
    }
    expect(events(sent).filter((e) => e.type === 'FIELD')).toHaveLength(150);
  });

  it('値は 2KB（UTF-8 バイト）に切る', async () => {
    const { tr, sent } = make();
    tr.startTrace({ pcTabKey: 'A', isTest: false });
    tr.record({ type: 'FIELD', field: 'memo', valueAfter: 'あ'.repeat(2000) });
    await tr.flush();
    const f = events(sent).find((e) => e.type === 'FIELD')!;
    expect(new TextEncoder().encode(f.valueAfter!).length).toBeLessThanOrEqual(2048);
  });

  it('setEnabled(false) の間は record しても溜めない', () => {
    const { tr } = make();
    tr.startTrace({ pcTabKey: 'A', isTest: false });
    const p = tr.pending();
    tr.setEnabled(false);
    tr.record({ type: 'CLICK', target: 'x' });
    expect(tr.pending()).toBe(p);
    tr.setEnabled(true);
    tr.record({ type: 'CLICK', target: 'x' });
    expect(tr.pending()).toBe(p + 1);
  });

  it('slipId / counterSessionId は setContext 以降の事象にだけ付く', async () => {
    const { tr, sent } = make();
    tr.startTrace({ pcTabKey: 'A', isTest: false });
    tr.record({ type: 'CLICK', target: 'before' });
    tr.setContext({ slipId: 77, counterSessionId: 'cs-1' });
    tr.record({ type: 'CLICK', target: 'after' });
    await tr.flush();
    const c = events(sent).filter((e) => e.type === 'CLICK');
    expect(c[0].slipId).toBeUndefined();
    expect(c[0].counterSessionId).toBeUndefined();
    expect(c[1]).toMatchObject({ slipId: 77, counterSessionId: 'cs-1' });
  });

  it('タブ A→B→A と切り替えると A は同じ traceId に戻り、切替ごとに TAB_SWITCH が 1 件出る', async () => {
    const { tr, sent } = make();
    const a1 = tr.startTrace({ pcTabKey: 'A', isTest: false });
    const b = tr.startTrace({ pcTabKey: 'B', isTest: false });
    const a2 = tr.startTrace({ pcTabKey: 'A', isTest: false });
    expect(a2).toBe(a1);
    expect(b).not.toBe(a1);
    await tr.flush();
    const sw = events(sent).filter((e) => e.type === 'TAB_SWITCH');
    expect(sw).toHaveLength(2);
    expect(events(sent).filter((e) => e.type === 'TRACE_START')).toHaveLength(2);
  });

  it('endTrace 後の同じ pcTabKey は新しい traceId', () => {
    const { tr } = make();
    const a1 = tr.startTrace({ pcTabKey: 'A', isTest: false });
    tr.endTrace('PRINTED');
    expect(tr.startTrace({ pcTabKey: 'A', isTest: false })).not.toBe(a1);
  });

  it('*For は current ではなく指定の鍵の軌跡へ書く（保存の途中で別タブへ移っても B を汚さない）', async () => {
    const { tr, sent } = make();
    const a = tr.startTrace({ pcTabKey: 'A', isTest: false, traceKey: 'A#1' });
    const b = tr.startTrace({ pcTabKey: 'B', isTest: false, traceKey: 'B#1' });
    tr.setContextFor('A#1', { slipId: 501 });
    tr.recordFor('A#1', { type: 'MILESTONE', target: 'SAVED' });
    tr.record({ type: 'CLICK', target: 'in-b' });
    await tr.flush();
    const ev = events(sent);
    expect(ev.find((e) => e.type === 'MILESTONE')).toMatchObject({ traceId: a, slipId: 501, pcTabKey: 'A' });
    const click = ev.find((e) => e.type === 'CLICK')!;
    expect(click.traceId).toBe(b);
    expect(click.slipId).toBeUndefined();
  });

  it('currentKey / recordStartedIn: API は出した時の軌跡へ書く（応答の間に別タブへ移っても B を汚さない・第 4 歩）', async () => {
    const { tr, sent } = make();
    expect(tr.currentKey()).toBeNull();
    const a = tr.startTrace({ pcTabKey: 'A', isTest: false, traceKey: 'A#1' });
    const startedIn = tr.currentKey();
    expect(startedIn).toBe('A#1');
    const b = tr.startTrace({ pcTabKey: 'B', isTest: false, traceKey: 'B#1' });
    expect(tr.currentKey()).toBe('B#1');
    tr.recordStartedIn(startedIn, { type: 'API', meta: { path: '/slips', ms: 1200 } });
    await tr.flush();
    const api = events(sent).find((e) => e.type === 'API')!;
    expect(api.traceId).toBe(a);
    expect(api.traceId).not.toBe(b);
  });

  it('recordStartedIn: 出した時の軌跡が閉じた／鍵が無いなら、今の軌跡へ書く（落とさない）', async () => {
    const { tr, sent } = make();
    tr.startTrace({ pcTabKey: 'A', isTest: false, traceKey: 'A#1' });
    tr.endTraceFor('A#1', 'PRINTED');
    const b = tr.startTrace({ pcTabKey: 'B', isTest: false, traceKey: 'B#1' });
    tr.recordStartedIn('A#1', { type: 'API', meta: { path: '/x', ms: 1 } });
    tr.recordStartedIn(null, { type: 'API', meta: { path: '/y', ms: 2 } });
    await tr.flush();
    const apis = events(sent).filter((e) => e.type === 'API');
    expect(apis.map((e) => e.traceId)).toEqual([b, b]);
  });

  it('同じ pcTabKey でも traceKey が違えば別の軌跡（同じタブの次の 1 枚）。DB の pcTabKey はタブ id のまま', async () => {
    const { tr, sent } = make();
    const r1 = tr.startTrace({ pcTabKey: 'A', isTest: false, traceKey: 'A#1' });
    tr.endTraceFor('A#1', 'PRINTED');
    const r2 = tr.startTrace({ pcTabKey: 'A', isTest: false, traceKey: 'A#2' });
    tr.record({ type: 'CLICK', target: 'next' });
    await tr.flush();
    expect(r2).not.toBe(r1);
    const click = events(sent).find((e) => e.type === 'CLICK')!;
    expect(click).toMatchObject({ traceId: r2, pcTabKey: 'A' });
    expect(events(sent).some((e) => e.type === 'TAB_SWITCH')).toBe(false);
  });

  it('キューが上限を超えたら古い方から捨てる（新しい MAX_QUEUE 件が残る）', async () => {
    const { tr, sent } = make();
    tr.startTrace({ pcTabKey: 'A', isTest: false });
    for (let i = 0; i < MAX_QUEUE + 50; i++) tr.record({ type: 'MILESTONE', target: `m${i}` });
    expect(tr.pending()).toBe(MAX_QUEUE);
    await tr.flush();
    const ms = events(sent).filter((e) => e.type === 'MILESTONE');
    expect(ms[ms.length - 1].target).toBe(`m${MAX_QUEUE + 49}`);
    expect(ms.some((e) => e.target === 'm0')).toBe(false);
  });

  it('randomUUID の無い環境でも記録でき、eventUid は UUID 形', async () => {
    const orig = globalThis.crypto;
    vi.stubGlobal('crypto', { getRandomValues: orig.getRandomValues.bind(orig) });
    try {
      const sent: PcTraceBatch[] = [];
      const tr = createPcTraceTracker({ version: 'v1', browserId: 'b1', send: async (b) => { sent.push(b); } });
      tr.startTrace({ pcTabKey: 'A', isTest: false });
      tr.record({ type: 'MILESTONE', target: 'x' });
      await tr.flush();
      const ev = sent.flatMap((b) => b.events);
      expect(ev.length).toBeGreaterThan(0);
      expect(ev[0].eventUid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    } finally { vi.unstubAllGlobals(); }
  });
});
