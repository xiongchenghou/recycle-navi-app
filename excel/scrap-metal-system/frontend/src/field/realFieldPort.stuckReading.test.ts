import { describe, expect, it } from 'vitest';
import type { FieldRow } from './fieldModel';
import { createRealFieldRuntime } from './realFieldPort';
import { createFakeFieldBackend, FAKE_FIELD_API } from './realFieldPortFakeBackend';

// 一度の書き込み失敗（後端 500・結果の記録なし）で来場の削除・行の削除が永久に止まった不具合（2026-11-07 DT3 12 番・本地で再現）
const stillTimers = { setTimeout: (() => 0) as unknown as typeof setTimeout, clearTimeout: (() => undefined) as typeof clearTimeout };
const stillIntervals = { setInterval: (() => 0) as unknown as typeof setInterval, clearInterval: (() => undefined) as typeof clearInterval };
const NOW = Date.parse('2026-10-18T01:23:00Z');

async function setup() {
  const backend = createFakeFieldBackend({ now: () => NOW });
  const rt = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl: backend.fetchImpl, timers: stillTimers, intervals: stillIntervals, now: () => NOW });
  await rt.pair(backend.pairingCode);
  rt.port.subscribe(() => undefined, () => undefined);
  return { backend, port: rt.port };
}
const row = (over: Partial<FieldRow> = {}): FieldRow => ({
  key: 'tmp-1', readingId: null, lineId: null, productId: '101', productName: 'アルミ', gross: '100', tare: '0', dustRate: '0', deduction: '0', ...over,
});

/** 1 行目は保存済み・2 行目の記録が 500 で止まった来場 */
async function stuck() {
  const s = await setup();
  const first = await s.port.saveRow(await s.port.createWork('12'), row());
  s.backend.failWrites('completeReading');
  await expect(s.port.saveRow(first, row({ key: 'tmp-2', gross: '9' }))).rejects.toBeTruthy();
  return { ...s, tab: first, saved: first.rows.find((r) => r.readingId)! };
}

describe('記録できなかった読取で削除が止まらない', () => {
  it('🔴 他の行を消せる（返事のある失敗は人の削除を止めない）', async () => {
    const { port, backend, tab, saved } = await stuck();
    const after = await port.removeRow(tab, saved);
    expect(after.rows.some((r) => r.readingId === saved.readingId)).toBe(false);
    expect(backend.writes('removeReading')).toHaveLength(1);
  });

  it('🔴 来場ごと削除できる', async () => {
    const { port, backend, tab } = await stuck();
    await port.discard(tab);
    expect(backend.writes('discardWork')).toHaveLength(1);
  });

  it('🔴 同じ失敗を無限に送り直さない（読み直し 3 回で手放す）', async () => {
    const { port, backend } = await stuck();
    const start = backend.writes('completeReading').length;
    for (let i = 0; i < 10; i++) await port.pollNow();
    const sent = backend.writes('completeReading').length - start;
    expect(sent).toBeGreaterThan(0);
    expect(sent).toBeLessThanOrEqual(3);
    const settledAt = backend.writes('completeReading').length;
    for (let i = 0; i < 5; i++) await port.pollNow();
    expect(backend.writes('completeReading')).toHaveLength(settledAt);
  });

  it('途中で後端が直れば、読み直しの送り直しで記録される（手放さない・二重に入らない）', async () => {
    const { port, backend } = await stuck();
    backend.stopFailingWrites();
    await port.pollNow();
    const tabs = await port.recheck();
    expect(tabs[0].rows.map((r) => r.gross).filter((g) => g === '9')).toHaveLength(1);
  });

  it('🔴 記録されないまま誰も書いていない読取（重量なし）も、人の削除を止めない', async () => {
    const s = await setup();
    const first = await s.port.saveRow(await s.port.createWork('12'), row());
    await expect(s.port.saveRow(first, row({ key: 'tmp-2', gross: '' }))).rejects.toBeTruthy();
    await s.port.removeRow(first, first.rows.find((r) => r.readingId)!);
    expect(s.backend.writes('removeReading')).toHaveLength(1);
  });

  it('🔴 網が切れて結果が分からないうちは手放さない（届いているかも知れない読取は消さない）', async () => {
    const s = await setup();
    const first = await s.port.saveRow(await s.port.createWork('12'), row());
    s.backend.loseNext('write');
    await expect(s.port.saveRow(first, row({ key: 'tmp-2', gross: '9' }))).rejects.toBeTruthy();
    s.backend.setOffline(true);
    const saved = first.rows.find((r) => r.readingId)!;
    await expect(s.port.removeRow(first, saved)).rejects.toBeTruthy();
    expect(s.backend.writes('removeReading')).toHaveLength(0);
    s.backend.setOffline(false);
    const tabs = await s.port.recheck();
    expect(tabs[0].rows.some((r) => r.gross === '9')).toBe(true); // 手放していれば失われる
  });

  it('🔴 記録が失敗したあと網が切れても、返事が無いうちの削除で読取を捨てない（つながれば記録される）', async () => {
    const { port, backend, tab, saved } = await stuck();
    backend.setOffline(true);
    backend.stopFailingWrites();
    await expect(port.removeRow(tab, saved)).rejects.toBeTruthy();
    backend.setOffline(false);
    const tabs = await port.recheck();
    expect(tabs[0].rows.filter((r) => r.gross === '9' && r.readingId)).toHaveLength(1);
    expect(backend.writes('removeReading')).toHaveLength(0);
  });
});
