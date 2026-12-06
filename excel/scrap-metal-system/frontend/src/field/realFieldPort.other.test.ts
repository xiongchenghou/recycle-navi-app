import { describe, expect, it } from 'vitest';
import { hasProduct, isFilledRow, isOtherRow, OTHER_PRODUCT_ID, rowNeedsProduct, rowUnsaved, type FieldRow } from './fieldModel';
import { createRealFieldRuntime, fieldWireProduct } from './realFieldPort';
import { createFakeFieldBackend, FAKE_BACKEND_CATALOG, FAKE_FIELD_API } from './realFieldPortFakeBackend';
import { decodeFieldSnapshot, UNASSIGNED_REVISION } from '../utils/fieldSharedWorkSnapshot';
import { isFieldRowWithoutName, mergeFieldReadings, readingValuesOf } from '../utils/fieldOrderTabs';
import { canSaveTab } from '../utils/slipTabState';

// 「その他」だけ量る（大王 11-08 卡答「主档没有的货选『その他』只称重，品名由内场定，不自动建商品」）。
// 後端・協議は裁定 141（10-26）の「品名未入力」をそのまま使う: itemId ""・kg・masterRevision 0×64。外場の行は productId ''。
const stillTimers = { setTimeout: (() => 0) as unknown as typeof setTimeout, clearTimeout: (() => undefined) as typeof clearTimeout };
const stillIntervals = { setInterval: (() => 0) as unknown as typeof setInterval, clearInterval: (() => undefined) as typeof clearInterval };
const NOW = Date.parse('2026-11-12T01:00:00Z');

async function setup() {
  const backend = createFakeFieldBackend({ now: () => NOW });
  const rt = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl: backend.fetchImpl, timers: stillTimers, intervals: stillIntervals, now: () => NOW });
  await rt.pair(backend.pairingCode);
  return { backend, port: rt.port };
}

const row = (over: Partial<FieldRow> = {}): FieldRow => ({
  key: 'tmp-1', readingId: null, lineId: null, productId: OTHER_PRODUCT_ID, productName: '', gross: '80', tare: '0', dustRate: '0', deduction: '0', ...over,
});

describe('「その他」の行の判定（null＝まだ選んでいない・""＝その他・"gomi"＝ゴミ）', () => {
  it('その他は品目を選んだ行として数える（総重量があれば送れる行・書き込む行）', () => {
    const other = row();
    expect(isOtherRow(other)).toBe(true);
    expect(hasProduct(other)).toBe(true);
    expect(rowNeedsProduct(other)).toBe(false);
    expect(isFilledRow(other)).toBe(true);
    expect(rowUnsaved(other)).toBe(true);
  });
  it('まだ選んでいない行（null）は今までどおり品名待ち・送れる行に数えない（旧外場の行と同じ）', () => {
    const blank = row({ productId: null });
    expect(isOtherRow(blank)).toBe(false);
    expect(hasProduct(blank)).toBe(false);
    expect(rowNeedsProduct(blank)).toBe(true);
    expect(isFilledRow(blank)).toBe(false);
    expect(rowUnsaved(blank)).toBe(false);
  });
  it('書き込み用の品目は品名未入力の番兵（一覧に無くても・一覧の品目と取り違えない）', () => {
    expect(fieldWireProduct('', new Map())).toMatchObject({ productId: '', unitCode: 'kg', masterRevision: UNASSIGNED_REVISION, defaultDustRateRaw: '0', defaultWeightDeductionRaw: '0' });
  });
});

describe('その他の行を外場から送る → PC は「品名未入力」で受ける（端から端まで）', () => {
  it('後端へは itemId ""・版 0×64 で書き、主档の品目は増えない・PC では品名が空の行で、保存は品名で止まり、行は落ちない', async () => {
    const { backend, port } = await setup();
    const before = (await port.catalog()).length;
    const tab = await port.createWork('1234');
    const saved = await port.saveRow(tab, row({ gross: '80', tare: '5' }));
    // 外場の画面: 後端が確かめた行が返り、その他のまま
    expect(saved.rows).toHaveLength(1);
    expect(saved.rows[0]).toMatchObject({ productId: OTHER_PRODUCT_ID, gross: '80', tare: '5' });
    expect(saved.rows[0].readingId).toBeTruthy();
    // 後端へ送った値: 品名未入力の番兵（名前は送らない）
    const done = backend.writes('completeReading').at(-1)!.body.command;
    expect(done.payload.masterRevision).toBe(UNASSIGNED_REVISION);
    // 主档は増えない（「その他」を品目として作らない）
    expect((await port.catalog()).length).toBe(before);
    expect(FAKE_BACKEND_CATALOG.some((p) => p.name === 'その他')).toBe(false);

    // PC: 同じ作業の快照を読む → 品名が空の行・重量は見える
    // 偽の後端が PC へ返すのと同じ包み（/shared-work/business-snapshot-v2）を PC の解読器で解く
    const snap = decodeFieldSnapshot(JSON.parse(JSON.stringify({ wireVersion: 'field-producer/1', kind: 'snapshotV2', result: backend.works.get(saved.workId!) })));
    const values = readingValuesOf(snap, (id) => FAKE_BACKEND_CATALOG.find((p) => p.productId === id)?.name ?? null);
    const [readingId, v] = [...values.entries()][0];
    expect(v).toMatchObject({ productId: '', productName: '', gross: '80', tare: '5' });
    const merged = mergeFieldReadings([], [{ ...v, readingId }], () => '0').items;
    expect(merged).toHaveLength(1); // 落とさない
    expect(isFieldRowWithoutName(merged[0])).toBe(true); // 品名の欄に赤い「品名未入力」・印刷の門もこれで止まる
    expect(canSaveTab({ plateNo: '1234', customerName: '客', items: merged }).missing).toContain('品名');
  });

  it('その他でも皮重・ダスト率・重量引は量った値のまま書く（品目の既定値が無いだけ・黙って落とさない）', async () => {
    const { port } = await setup();
    await port.catalog();
    const saved = await port.saveRow(await port.createWork('1234'), row({ gross: '200', tare: '20', dustRate: '5', deduction: '3' }));
    expect(saved.rows[0]).toMatchObject({ productId: OTHER_PRODUCT_ID, gross: '200', tare: '20', dustRate: '5', deduction: '3' });
  });

  it('旧外場（その他の釦が無い）: 品名を選ばない行は今までどおり書かない（後端へ何も送らない）', async () => {
    const { backend, port } = await setup();
    await port.catalog();
    const tab = await port.createWork('1234');
    await expect(port.saveRow(tab, row({ productId: null }))).rejects.toMatchObject({ code: 'FIELD_PRODUCT_UNKNOWN' });
    expect(backend.writes('completeReading')).toHaveLength(0);
  });

  it('その他の行を後で本物の品目へ直す（外場で選び直す）→ 同じ読取の修正・品目が入る', async () => {
    const { port } = await setup();
    await port.catalog();
    const saved = await port.saveRow(await port.createWork('1234'), row());
    const fixed = await port.saveRow(saved, { ...saved.rows[0], productId: '101', productName: 'アルミ' });
    expect(fixed.rows).toHaveLength(1);
    expect(fixed.rows[0]).toMatchObject({ productId: '101', gross: '80', readingId: saved.rows[0].readingId });
  });

  it('本物の品目の行をその他へ直す → 同じ読取の修正・自動の率は 0 へ', async () => {
    const { port } = await setup();
    await port.catalog();
    const saved = await port.saveRow(await port.createWork('1234'), row({ productId: '101', productName: 'アルミ' }));
    const other = await port.saveRow(saved, { ...saved.rows[0], productId: OTHER_PRODUCT_ID, productName: '' });
    expect(other.rows).toHaveLength(1);
    expect(other.rows[0]).toMatchObject({ productId: OTHER_PRODUCT_ID, gross: '80', readingId: saved.rows[0].readingId });
  });
});

describe('その他の行の書き込みが一度落ちても、送り直しで品名未入力のまま記録される', () => {
  it('🔴 記録が 500 で止まった その他 の行 → 後端が直って送り直す → 1 行・番兵の版', async () => {
    const { backend, port } = await setup();
    port.subscribe(() => undefined, () => undefined);
    await port.catalog();
    const tab = await port.createWork('1234');
    backend.failWrites('completeReading');
    await expect(port.saveRow(tab, row())).rejects.toBeTruthy();
    backend.stopFailingWrites();
    await port.pollNow();
    const tabs = await port.recheck();
    const recorded = tabs[0].rows.filter((r) => r.readingId);
    expect(recorded).toHaveLength(1); // 二重に入らない
    expect(recorded[0]).toMatchObject({ productId: OTHER_PRODUCT_ID, gross: '80' });
    expect(backend.writes('completeReading').at(-1)!.body.command.payload.masterRevision).toBe(UNASSIGNED_REVISION);
  });
});
