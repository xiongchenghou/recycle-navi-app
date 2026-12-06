import { describe, expect, it } from 'vitest';
import type { FieldRow } from './fieldModel';
import { createRealFieldRuntime } from './realFieldPort';
import { createFakeFieldBackend, FAKE_FIELD_API } from './realFieldPortFakeBackend';

// #1477 A 査読: 変化待ちは起きるたびに pollNow → recheck → settleReading を回す。11-09 ② で版ずれの自動送り直しが入ったので、
// 「頻繁に起きる＋自動で送り直す」が重なっても releaseUnsettledReadings が<b>届いている／届けられる読取を手放さない</b>ことを本物の
// 接続（fieldWorkConnection）と後端の写し（版だけで判定する格の書き込み）で確かめる。
const stillTimers = { setTimeout: (() => 0) as unknown as typeof setTimeout, clearTimeout: (() => undefined) as typeof clearTimeout };
const stillIntervals = { setInterval: (() => 0) as unknown as typeof setInterval, clearInterval: (() => undefined) as typeof clearInterval };
const NOW = Date.parse('2026-11-09T01:23:00Z');
const row = (over: Partial<FieldRow> = {}): FieldRow => ({
  key: 'tmp-1', readingId: null, lineId: null, productId: '101', productName: 'アルミ', gross: '100', tare: '0', dustRate: '0', deduction: '0', ...over,
});

async function setup() {
  const backend = createFakeFieldBackend({ now: () => NOW });
  const rt = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl: backend.fetchImpl, timers: stillTimers, intervals: stillIntervals, now: () => NOW });
  await rt.pair(backend.pairingCode);
  rt.port.subscribe(() => undefined, () => undefined);
  const tab = await rt.port.saveRow(await rt.port.createWork('12'), row());
  const r = tab.rows[0];
  const inputsOf = () => backend.works.get(tab.workId!)!.kernel.result.state.lines[r.lineId!].readings[r.readingId!].inputs as Record<string, string>;
  return { backend, port: rt.port, tab, r, inputsOf };
}
/** 変化待ちが立て続けに起きた（長ポーリングが毎回すぐ答えた） */
const wakes = async (port: { pollNow(): Promise<void> }, n = 10) => { for (let i = 0; i < n; i++) await port.pollNow(); };

describe('🔴 長ポーリングが頻繁に起きる＋自動送り直しでも、読取を誤って手放さない', () => {
  it('直しの返事が届かず（後端は記録済み）、その間に内場が別の格を直した → 10 回起きても値は両方残り、送り直しは増えない', async () => {
    const { backend, port, tab, r, inputsOf } = await setup();
    backend.loseNext('write');
    await port.saveRow(tab, { ...r, gross: '120' }).catch(() => undefined);   // 返事が届かない＝結果が分からない
    backend.officeCorrects(tab.workId!, r.lineId!, r.readingId!, { deductionWeight: '5' });
    const before = backend.writes('correctReading').length;
    const from = backend.requests.length;
    await wakes(port);
    // 最初に起きた 1 回だけ結果を問い合わせて片付き、残り 9 回は一覧を読むだけ（問い合わせ・送り直しを繰り返さない）
    expect(backend.requests.slice(from).filter((q) => q.path.endsWith('business-query'))).toHaveLength(1);
    expect(inputsOf()).toMatchObject({ weight: '120', deductionWeight: '5' });
    expect(backend.writes('correctReading').length - before).toBeLessThanOrEqual(1);   // 問い合わせで済む（同じ要求を何度も送らない）
    const tabs = await port.recheck();
    const seen = tabs.find((t) => t.workId === tab.workId)!.rows.find((x) => x.readingId === r.readingId)!;
    expect(seen).toMatchObject({ gross: '120', deduction: '5' });   // 手放していない（読取 id のまま・未保存に落ちていない）
    expect(tabs.find((t) => t.workId === tab.workId)!.rows).toHaveLength(1);
  });

  it('内場が先に直して版がずれた直しは、自分の格だけ重ねて送り直す → その後 10 回起きても同じ値を送り直さない', async () => {
    const { backend, port, tab, r, inputsOf } = await setup();
    backend.officeCorrects(tab.workId!, r.lineId!, r.readingId!, { deductionWeight: '5' });   // 外場はまだ読み直していない
    await port.saveRow(tab, { ...r, gross: '130' });
    expect(inputsOf()).toMatchObject({ weight: '130', deductionWeight: '5' });   // 内場の重量引を黙って 0 へ戻さない
    const settled = backend.writes('correctReading').length;
    await wakes(port);
    expect(backend.writes('correctReading')).toHaveLength(settled);
    expect(inputsOf()).toMatchObject({ weight: '130', deductionWeight: '5' });
  });
});
