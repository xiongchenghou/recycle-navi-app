import { describe, expect, it } from 'vitest';
import { GOMI_PRODUCT_ID, type FieldRow } from './fieldModel';
import {
  UNDO_MS, clearTargets, grossClearable, placeLocalRows, revivedRow, undoDismissedBy, undoLayerOpen, undoVisible, weightsChanged, withGrossCleared, withWeightsOf,
  type FieldUndoOffer,
} from './fieldUndo';

const row = (o: Partial<FieldRow> = {}): FieldRow => ({
  key: 'r:1', readingId: '1', lineId: 'L1', productId: 'p1', productName: '銅', gross: '120', tare: '20', dustRate: '0', deduction: '0', ...o,
});

describe('fieldUndo（大王 11-01 改動清单 第二版 3・4・5）', () => {
  it('条は 15 秒（手套版: 手袋で押し直すのに 8 秒は短い・D 草稿 KhBhxsTwDTxJV5ApcJZmxm）', () => { expect(UNDO_MS).toBe(15000); });

  it('weightsChanged は重量 4 欄のどれかで真・品名では偽', () => {
    expect(weightsChanged(row(), row())).toBe(false);
    expect(weightsChanged(row(), row({ gross: '121' }))).toBe(true);
    expect(weightsChanged(row(), row({ tare: '21' }))).toBe(true);
    expect(weightsChanged(row(), row({ dustRate: '5' }))).toBe(true);
    expect(weightsChanged(row(), row({ deduction: '1' }))).toBe(true);
    expect(weightsChanged(row(), row({ productName: '真鍮', productId: 'p2' }))).toBe(false);
  });

  it('withWeightsOf は重量だけ戻し、読取と品名は今のまま', () => {
    const cur = row({ readingId: '9', lineId: 'L9', productName: '真鍮', gross: '300', tare: '1', dustRate: '5', deduction: '2' });
    expect(withWeightsOf(cur, row())).toEqual({ ...cur, gross: '120', tare: '20', dustRate: '0', deduction: '0' });
  });

  it('revivedRow は読取を外して新しいキーで書き直す形', () => {
    const r = revivedRow(row({ attempt: 'a1' }), 'local:7');
    expect(r).toMatchObject({ key: 'local:7', readingId: null, lineId: null, attempt: null, productId: 'p1', gross: '120', tare: '20' });
  });

  it('clearTargets は直せる行だけ', () => {
    const rows = [row({ key: 'a' }), row({ key: 'b' }), row({ key: 'c' })];
    expect(clearTargets(rows, (r) => r.key !== 'b').map((r) => r.key)).toEqual(['a', 'c']);
    // 事務所（PC）が足した行は直せても消さない（変異 U3: isOfficeRow を外しても緑だった）
    const withOffice = [row({ key: 'a' }), row({ key: 'o', readingId: 'pc-1' })];
    expect(clearTargets(withOffice, () => true).map((r) => r.key)).toEqual(['a']);
  });

  it('grossClearable：直せる・値あり・打っていない・ゴミでない ときだけ', () => {
    expect(grossClearable(row(), true, false)).toBe(true);
    expect(grossClearable(row(), false, false)).toBe(false);
    expect(grossClearable(row(), true, true)).toBe(false);
    expect(grossClearable(row({ gross: '' }), true, false)).toBe(false);
    expect(grossClearable(row({ gross: '  ' }), true, false)).toBe(false);
    expect(grossClearable(row({ productId: GOMI_PRODUCT_ID }), true, false)).toBe(false);
  });

  it('withGrossCleared は総重量だけ空・調整は残す', () => {
    expect(withGrossCleared(row({ tare: '5', deduction: '3' }))).toEqual(row({ gross: '', tare: '5', deduction: '3' }));
  });

  it('undoVisible は同じタブのときだけ', () => {
    const o: FieldUndoOffer = { id: 1, tabKey: 't1', text: 'x', revert: () => undefined };
    expect(undoVisible(o, 't1')).toBe(true);
    expect(undoVisible(o, 't2')).toBe(false);
    expect(undoVisible(null, 't1')).toBe(false);
  });

  it('🔴 undoVisible は層が開いている間は出さない（11-13「不挡手」）', () => {
    const o: FieldUndoOffer = { id: 1, tabKey: 't1', text: 'x', revert: () => undefined };
    expect(undoVisible(o, 't1', true)).toBe(false);
    expect(undoVisible(o, 't1', false)).toBe(true);
  });

  it('🔴 undoLayerOpen: 層は 5 つとも 1 つずつ数える（A #1618 意見: どれを外しても赤）', () => {
    const none = { sheet: null, focus: null, menu: null, langOpen: false, discardAsk: null };
    expect(undoLayerOpen(none)).toBe(false);
    expect(undoLayerOpen({ ...none, sheet: { kind: 'product' } })).toBe(true);
    expect(undoLayerOpen({ ...none, focus: { rowKey: 'a', field: 'gross' } })).toBe(true); // 重量の鍵盤（大王の名指し）
    expect(undoLayerOpen({ ...none, menu: 'menu' })).toBe(true);
    expect(undoLayerOpen({ ...none, langOpen: true })).toBe(true);
    expect(undoLayerOpen({ ...none, discardAsk: { busy: false } })).toBe(true);
  });

  it('🔴 undoDismissedBy: 条の中を押したら残す・外（と的が無い）なら下げる', () => {
    const inside = { closest: (sel: string) => (sel === '[data-field-undo]' ? {} : null) };
    const outside = { closest: () => null };
    expect(undoDismissedBy(inside)).toBe(false);
    expect(undoDismissedBy(outside)).toBe(true);
    expect(undoDismissedBy(null)).toBe(true);
  });

  it('placeLocalRows は × で外した行を元の位置へ・下の行が居なければ末尾', () => {
    const a = row({ key: 'a' }), b = row({ key: 'b' }), c = row({ key: 'c' }), x = row({ key: 'local:1' }), y = row({ key: 'local:2' });
    expect(placeLocalRows([b, c], [x, y], { 'local:1': 'b' }).map((r) => r.key)).toEqual(['local:1', 'b', 'c', 'local:2']);
    expect(placeLocalRows([a, c], [x], { 'local:1': 'b' }).map((r) => r.key)).toEqual(['a', 'c', 'local:1']);
    expect(placeLocalRows([a, b], [x], {}).map((r) => r.key)).toEqual(['a', 'b', 'local:1']);
  });
});
