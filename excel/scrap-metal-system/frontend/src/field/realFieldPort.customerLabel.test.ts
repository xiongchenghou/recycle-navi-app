import { describe, expect, it } from 'vitest';
import type { FieldRow } from './fieldModel';
import { createRealFieldRuntime } from './realFieldPort';
import { createFakeFieldBackend, FAKE_FIELD_API } from './realFieldPortFakeBackend';

// 外場に見せる客の名（任務 3）: 後端 extras.customerLabel → FieldTab.customerLabel。画面（名前の枠）は 2.3
const stillTimers = { setTimeout: (() => 0) as unknown as typeof setTimeout, clearTimeout: (() => undefined) as typeof clearTimeout };
const stillIntervals = { setInterval: (() => 0) as unknown as typeof setInterval, clearInterval: (() => undefined) as typeof clearInterval };
const NOW = Date.parse('2026-11-12T01:00:00Z');
const row = (): FieldRow => ({ key: 'tmp-1', readingId: null, lineId: null, productId: '101', productName: 'アルミ', gross: '80', tare: '0', dustRate: '0', deduction: '0' });

describe('客の名（内場のタブ）を外場のタブへ', () => {
  it('🔴 内場が名を送ったら次の読みで customerLabel に入る・消したら null（何も出さない）', async () => {
    const backend = createFakeFieldBackend({ now: () => NOW });
    const rt = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl: backend.fetchImpl, timers: stillTimers, intervals: stillIntervals, now: () => NOW });
    await rt.pair(backend.pairingCode);
    const port = rt.port;
    port.subscribe(() => undefined, () => undefined);
    await port.catalog();
    const sent = await port.send(await port.saveRow(await port.createWork('1234'), row()));
    expect((await port.recheck()).find((t) => t.workId === sent.workId)?.customerLabel).toBeNull();
    backend.setCustomerLabel(sent.workId!, '山田 太郎');
    await port.pollNow();
    expect((await port.recheck()).find((t) => t.workId === sent.workId)?.customerLabel).toBe('山田 太郎');
    backend.setCustomerLabel(sent.workId!, null);
    await port.pollNow();
    expect((await port.recheck()).find((t) => t.workId === sent.workId)?.customerLabel).toBeNull();
  });
});
