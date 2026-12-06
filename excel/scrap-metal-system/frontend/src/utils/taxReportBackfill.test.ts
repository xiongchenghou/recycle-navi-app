import { describe, it, expect } from 'vitest';
import {
  backfillPreviewOutcome,
  confirmedSlipIds,
  backfillDoneMessage,
} from './taxReportBackfill';
import type { TaxReportBackfillResult, TaxReportBackfillRow } from '../types';

function row(over: Partial<TaxReportBackfillRow> = {}): TaxReportBackfillRow {
  return {
    slipId: 1,
    slipNo: 47550,
    transactionDate: '2026-07-10',
    customerName: '西田金属',
    totalAmount: 308000,
    paymentMethod: 'MONTHLY',
    result: '対象',
    blocked: false,
    ...over,
  };
}

function result(over: Partial<TaxReportBackfillResult> = {}): TaxReportBackfillResult {
  return {
    dryRun: true,
    count: 1,
    totalAmount: 308000,
    blockedCount: 0,
    blockedAmount: 0,
    rows: [row()],
    ...over,
  };
}

describe('backfillPreviewOutcome: dryRun の結果をどう見せるか', () => {
  it('補完できる対象があればダイアログを開く', () => {
    expect(backfillPreviewOutcome(result())).toEqual({ action: 'open' });
  });

  it('対象も手動対応もゼロなら開かずに知らせるだけ', () => {
    const o = backfillPreviewOutcome(result({ count: 0, totalAmount: 0, rows: [] }));
    expect(o.action).toBe('notice');
    if (o.action === 'notice') expect(o.tone).toBe('info');
  });

  it('補完できる対象が0でも作廃済みがあればダイアログを開く（何が起きているか見せる）', () => {
    // これを notice で握り潰すと「押しても何も起きない」に戻る
    const o = backfillPreviewOutcome(result({
      count: 0, totalAmount: 0, blockedCount: 1, blockedAmount: 445270,
      rows: [row({ blocked: true, result: '作廃済み出荷あり・要手動対応' })],
    }));
    expect(o).toEqual({ action: 'open' });
  });
});

describe('confirmedSlipIds: 実行時に後端へ渡す「人が見た集合」', () => {
  it('一覧に出した全行の slipId を返す（作廃済みの行も含む — 後端の対象集合と同じ母数）', () => {
    const ids = confirmedSlipIds(result({
      count: 1, blockedCount: 1,
      rows: [row({ slipId: 1 }), row({ slipId: 2, blocked: true })],
    }));
    expect(ids).toEqual([1, 2]);
  });

  it('空の一覧は空配列（undefined を返して確認省略に落ちない）', () => {
    expect(confirmedSlipIds(result({ count: 0, rows: [] }))).toEqual([]);
  });
});

describe('backfillDoneMessage: 作廃済みを成功数に混ぜない', () => {
  it('全件補完できたら成功として件数と合計を出す', () => {
    const m = backfillDoneMessage(result({
      dryRun: false, count: 2, totalAmount: 753270,
    }));
    expect(m.tone).toBe('success');
    expect(m.text).toContain('2件');
    expect(m.text).toContain('¥753,270');
  });

  it('作廃済みが混ざったら成功数から外し、手動対応を明示する', () => {
    const m = backfillDoneMessage(result({
      dryRun: false, count: 1, totalAmount: 308000,
      blockedCount: 1, blockedAmount: 445270,
    }));
    expect(m.tone).toBe('warning');
    expect(m.text).toContain('1件');
    expect(m.text).toContain('手動');
    // 「2件補完しました」と読める文言を出さないこと（偽成功の再発防止）
    expect(m.text).not.toContain('2件補完');
  });

  it('全件が作廃済みなら「補完できた伝票はありません」と言う', () => {
    const m = backfillDoneMessage(result({
      dryRun: false, count: 0, totalAmount: 0,
      blockedCount: 1, blockedAmount: 445270,
      rows: [row({ blocked: true })],
    }));
    expect(m.tone).toBe('warning');
    expect(m.text).toContain('補完できた伝票はありません');
    expect(m.text).toContain('1件');
  });

  it('対象ゼロでも件数を偽らない', () => {
    const m = backfillDoneMessage(result({
      dryRun: false, count: 0, totalAmount: 0, rows: [],
    }));
    expect(m.text).toContain('0件');
  });
});
