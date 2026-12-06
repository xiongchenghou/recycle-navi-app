import { describe, expect, it } from 'vitest';
import type { CustomerBatchResult } from '../api/customers';
import { batchOutcomeCounts, deleteConfirmNotice, deleteWarningKey, deleteWarningSummary, hideActionFor, refusedReasonKey, splitBatchPreview } from './customerBatchAction';

const result = (action: CustomerBatchResult['action'], results: CustomerBatchResult['results']): CustomerBatchResult => ({
  action, dryRun: true, results, counts: results.reduce<CustomerBatchResult['counts']>((acc, r) => ({ ...acc, [r.outcome]: (acc[r.outcome] ?? 0) + 1 }), {}),
});

describe('customerBatchAction（下見を確認画面の形へ）', () => {
  it('できる／できない／既にその状態を分け、削除なら居ない人以外を「代わりに隠す」へ回せる。注意つきの人も「できる」側', () => {
    const split = splitBatchPreview(result('DELETE', [
      { id: 1, outcome: 'WOULD_DO' },
      { id: 2, outcome: 'WOULD_DO', warnings: ['OUTSTANDING'] },
      { id: 3, outcome: 'FAILED', message: 'x' },
      { id: 4, outcome: 'NOT_FOUND' },
    ]));
    expect(split.actionable.map((i) => i.id)).toEqual([1, 2]);
    expect(split.refused.map((i) => i.id)).toEqual([3, 4]);
    expect(split.hideInstead).toEqual([1, 2, 3]);
    expect(split.unchanged).toBe(0);
  });

  it('隠すの下見は「代わりに隠す」を作らず、既に隠した人は数だけ', () => {
    const split = splitBatchPreview(result('HIDE', [
      { id: 1, outcome: 'WOULD_DO' }, { id: 2, outcome: 'UNCHANGED' }, { id: 3, outcome: 'BLOCKED', reason: 'CORPORATE' },
    ]));
    expect(split.hideInstead).toEqual([]);
    expect(split.unchanged).toBe(1);
    expect(split.refused.map((i) => i.id)).toEqual([3]);
  });

  it('削除の注意は消せる人だけを固定の順で「何が・何人」に畳み、0 人の事柄は出さない（大王 2026-11-02）', () => {
    expect(deleteWarningSummary([
      { id: 1, outcome: 'WOULD_DO', warnings: ['INVOICES', 'ID_RETENTION'] },
      { id: 2, outcome: 'WOULD_DO', warnings: ['INVOICES'] },
      { id: 3, outcome: 'WOULD_DO' },
      { id: 4, outcome: 'WOULD_DO', warnings: null },
    ])).toEqual([{ warning: 'ID_RETENTION', count: 1 }, { warning: 'INVOICES', count: 2 }]);
    expect(deleteWarningSummary([{ id: 1, outcome: 'WOULD_DO' }])).toEqual([]);
    expect(deleteWarningKey('VISIT_VERIFICATION')).toBe('customerBatch.warn.VISIT_VERIFICATION');
  });

  it('削除確認行の予約枠: 下見がまだ・別の客なら確かめ中、取れなかった・注意なしは空、注意があれば並べる', () => {
    expect(deleteConfirmNotice(5, null)).toEqual({ kind: 'checking' });
    expect(deleteConfirmNotice(5, { id: 6, warnings: ['INVOICES'] })).toEqual({ kind: 'checking' });
    expect(deleteConfirmNotice(5, { id: 5, warnings: null })).toEqual({ kind: 'none' });
    expect(deleteConfirmNotice(5, { id: 5, warnings: [] })).toEqual({ kind: 'none' });
    expect(deleteConfirmNotice(5, { id: 5, warnings: ['ID_RETENTION', 'INVOICES'] }))
      .toEqual({ kind: 'warnings', warnings: ['ID_RETENTION', 'INVOICES'] });
  });

  it('理由の文言キー: BLOCKED は理由ごと、居ない・失敗はそれぞれ', () => {
    expect(refusedReasonKey({ id: 1, outcome: 'BLOCKED', reason: 'CORPORATE' })).toBe('customerBatch.reason.CORPORATE');
    expect(refusedReasonKey({ id: 1, outcome: 'NOT_FOUND' })).toBe('customerBatch.reason.NOT_FOUND');
    expect(refusedReasonKey({ id: 1, outcome: 'FAILED', message: 'x' })).toBe('customerBatch.reason.FAILED');
  });

  it('実行結果の人数（既にその状態は数えない）と、一覧の状態ごとの隠す／戻す', () => {
    expect(batchOutcomeCounts({ action: 'HIDE', dryRun: false, results: [], counts: { DONE: 3, UNCHANGED: 2, BLOCKED: 1, FAILED: 1 } }))
      .toEqual({ done: 3, refused: 2 });
    expect(hideActionFor(false)).toBe('HIDE');
    expect(hideActionFor(true)).toBe('UNHIDE');
  });
});
