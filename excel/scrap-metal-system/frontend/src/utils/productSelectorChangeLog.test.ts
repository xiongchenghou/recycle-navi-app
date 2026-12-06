import { describe, expect, it } from 'vitest';
import type { PriceHistory } from '../types';
import {
  filterChangeLog, isShownProductChange, mergeChangeLog, parseCategoryReason, undoOfRow, type ChangeLogUndoContext,
} from './productSelectorChangeLog';

const ph = (id: number, at: string, changeType: string, extra: Partial<PriceHistory> = {}): PriceHistory => ({
  id, productId: 10, productName: '鉄くずA', oldPrice: 100, newPrice: 100, changeType: changeType as PriceHistory['changeType'],
  createdAt: at, operatorName: '共用-1', ...extra,
});
const ctx = (cat: string | undefined, known: string[] | null = ['鉄類', '雑品']): ChangeLogUndoContext => ({
  categoryOf: (id) => (id === 10 ? cat : undefined),
  knownCategories: known ? new Set(known) : null,
});

describe('変更履歴（裁定 201 第 2 期 ⑥）', () => {
  it('後端の分類変更の文（未分類＝空）を読む・読めない形は null', () => {
    expect(parseCategoryReason('分類変更: 鉄類 → 雑品')).toEqual({ from: '鉄類', to: '雑品' });
    expect(parseCategoryReason('分類変更: 未分類 → 鉄類')).toEqual({ from: '', to: '鉄類' });
    expect(parseCategoryReason('名称変更: A → B')).toBeNull();
    expect(parseCategoryReason('分類変更: A → B → C')).toBeNull(); // 区切りが割れる＝読まない
    expect(parseCategoryReason(undefined)).toBeNull();
  });

  it('品目マスタは 分類・外す／戻す・売値・本当に動いた値段だけ（改名・値の動かない行は出さない）', () => {
    expect(isShownProductChange(ph(1, 'x', 'CATEGORY'))).toBe(true);
    expect(isShownProductChange(ph(1, 'x', 'DEACTIVATE'))).toBe(true);
    expect(isShownProductChange(ph(1, 'x', 'ACTIVATE'))).toBe(true);
    expect(isShownProductChange(ph(1, 'x', 'SALE_PRICE'))).toBe(true);
    expect(isShownProductChange(ph(1, 'x', 'MANUAL', { newPrice: 120 }))).toBe(true);
    expect(isShownProductChange(ph(1, 'x', 'MANUAL'))).toBe(false); // ダスト率だけ等
    expect(isShownProductChange(ph(1, 'x', 'RENAME'))).toBe(false);
    expect(isShownProductChange(ph(1, 'x', 'RELATION'))).toBe(false);
  });

  it('模板と品目マスタを時刻の新しい順に 1 本へ（時刻の書き方が違っても並ぶ・同時刻は後の id が上）', () => {
    const rows = mergeChangeLog(
      [
        { id: 1, templateName: '見本A', kind: 'SAVE', versionNo: 4, at: '2026-11-05T10:36:00+09:00', signedName: '架空 太郎', actor: 'kyoyo1', savedBrowser: 'Chrome' },
        { id: 2, templateName: '見本B', kind: 'CREATE', at: '2026-10-31 12:15:00', actor: 'kyoyo1' },
        { kind: 'SAVE' }, // id の無い壊れた行は落とす
      ],
      [ph(7, '2026-11-01T15:02:10.123', 'CATEGORY', { changeReason: '分類変更: 鉄類 → 雑品' }), ph(8, '2026-11-01T15:02:10', 'DEACTIVATE'), ph(9, '2026-11-02T09:00:00', 'RENAME')],
    );
    expect(rows.map((r) => r.key)).toEqual(['t000000000001', 'p000000000008', 'p000000000007', 't000000000002']);
    const tplRow = rows[0];
    expect(tplRow.source === 'tpl' && tplRow.who).toBe('架空 太郎'); // 署名が先・無ければアカウント
    const created = rows[3];
    expect(created.source === 'tpl' && created.who).toBe('kyoyo1');
    expect(filterChangeLog(rows, 'prod').map((r) => r.key)).toEqual(['p000000000008', 'p000000000007']);
    expect(filterChangeLog(rows, 'tpl')).toHaveLength(2);
    expect(filterChangeLog(rows, 'all')).toHaveLength(4);
  });

  describe('記録から元に戻す（迷う行には出さない）', () => {
    const recat = (id: number, at: string, reason: string) => ph(id, at, 'CATEGORY', { changeReason: reason });

    it('🔴 分類変更は一番新しい行で、品目がいま移した先に在り、元の分類が主档に在るときだけ', () => {
      const rows = mergeChangeLog([], [recat(1, '2026-11-01T10:00:00', '分類変更: 鉄類 → 雑品')]);
      expect(undoOfRow(rows[0], rows, ctx('雑品'))).toEqual({ kind: 'recat', productId: 10, to: '鉄類' });
      expect(undoOfRow(rows[0], rows, ctx('鉄類'))).toBeNull(); // もう戻っている／別の所へ動いた
      expect(undoOfRow(rows[0], rows, ctx(undefined))).toBeNull(); // 外されている
      expect(undoOfRow(rows[0], rows, ctx('雑品', ['雑品']))).toBeNull(); // 元の分類が主档に無い
      expect(undoOfRow(rows[0], rows, ctx('雑品', null))).toBeNull(); // 分類がまだ取れていない
    });

    it('同じ品目のもっと新しい分類変更が在れば、古い行には出さない（未分類へ戻すのも出さない）', () => {
      const rows = mergeChangeLog([], [
        recat(1, '2026-11-01T10:00:00', '分類変更: 鉄類 → 雑品'),
        recat(2, '2026-11-02T10:00:00', '分類変更: 雑品 → 鉄類'),
        ph(3, '2026-11-03T10:00:00', 'CATEGORY', { productId: 11, changeReason: '分類変更: 未分類 → 鉄類' }),
      ]);
      const [newest11, newest10, old10] = rows;
      expect(undoOfRow(old10, rows, ctx('鉄類'))).toBeNull();
      expect(undoOfRow(newest10, rows, ctx('鉄類'))).toEqual({ kind: 'recat', productId: 10, to: '雑品' });
      expect(undoOfRow(newest11, rows, { categoryOf: () => '鉄類', knownCategories: new Set(['鉄類']) })).toBeNull();
    });

    it('🔴 行き来した品目の古い行は、いまの分類と合っても出さない（銅類→雑品→鉄類→雑品 のいちばん古い行で銅類へ飛ばさない）', () => {
      const rows = mergeChangeLog([], [
        recat(1, '2026-11-01T10:00:00', '分類変更: 銅類 → 雑品'),
        recat(2, '2026-11-02T10:00:00', '分類変更: 雑品 → 鉄類'),
        recat(3, '2026-11-03T10:00:00', '分類変更: 鉄類 → 雑品'),
      ]);
      const known = ctx('雑品', ['鉄類', '雑品', '銅類']);
      expect(undoOfRow(rows.find((r) => r.key === 'p000000000001')!, rows, known)).toBeNull();
      expect(undoOfRow(rows[0], rows, known)).toEqual({ kind: 'recat', productId: 10, to: '鉄類' });
    });

    it('🔴 外すは 外す／戻すのうち一番新しい行で、品目がいま選択肢に出ていないときだけ', () => {
      const rows = mergeChangeLog([], [ph(1, '2026-11-01T10:00:00', 'DEACTIVATE')]);
      expect(undoOfRow(rows[0], rows, ctx(undefined))).toEqual({ kind: 'remove', productId: 10 });
      expect(undoOfRow(rows[0], rows, ctx('鉄類'))).toBeNull(); // もう選択肢に出ている

      const later = mergeChangeLog([], [ph(1, '2026-11-01T10:00:00', 'DEACTIVATE'), ph(2, '2026-11-01T11:00:00', 'ACTIVATE')]);
      const deact = later.find((r) => r.key === 'p000000000001')!;
      expect(undoOfRow(deact, later, ctx(undefined))).toBeNull(); // 後で戻した記録が在る
      expect(undoOfRow(later[0], later, ctx(undefined))).toBeNull(); // 戻すの行・値段・模板には出さない
    });

    it('値段・模板の行には出さない', () => {
      const rows = mergeChangeLog(
        [{ id: 1, templateName: 'A', kind: 'DELETE', at: '2026-11-01T10:00:00' }],
        [ph(2, '2026-11-01T09:00:00', 'MANUAL', { newPrice: 120 })],
      );
      for (const r of rows) expect(undoOfRow(r, rows, ctx(undefined))).toBeNull();
    });
  });
});
