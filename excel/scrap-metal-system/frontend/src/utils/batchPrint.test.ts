import { describe, it, expect } from 'vitest';
import {
  initBatchPrint,
  batchPrintNext,
  batchPrintAbort,
  summarizeBatchPrint,
  createReentryGuard,
} from './batchPrint';

describe('batchPrint — 連続印刷の状態遷移', () => {
  it('初期状態: index 0 / 未完了', () => {
    expect(initBatchPrint()).toEqual({ index: 0, results: [], aborted: false, finished: false });
  });

  it('成功で次の伝票へ進む', () => {
    const s = batchPrintNext(initBatchPrint(), 3, 'SUCCESS');
    expect(s.index).toBe(1);
    expect(s.results).toEqual(['SUCCESS']);
    expect(s.finished).toBe(false);
  });

  it('失敗しても次の伝票へ進む（失敗分はサーバー側で補打キューへ）', () => {
    const s = batchPrintNext(initBatchPrint(), 3, 'FAILED');
    expect(s.index).toBe(1);
    expect(s.results).toEqual(['FAILED']);
    expect(s.finished).toBe(false);
  });

  it('全件処理で finished になる', () => {
    let s = initBatchPrint();
    s = batchPrintNext(s, 2, 'SUCCESS');
    s = batchPrintNext(s, 2, 'FAILED');
    expect(s.finished).toBe(true);
    expect(s.aborted).toBe(false);
  });

  it('finished 後の next は無視される', () => {
    const s = batchPrintNext(initBatchPrint(), 1, 'SUCCESS');
    const after = batchPrintNext(s, 1, 'FAILED');
    expect(after).toEqual(s);
  });

  it('中断: 残り件数を処理せず終了', () => {
    let s = batchPrintNext(initBatchPrint(), 5, 'SUCCESS');
    s = batchPrintAbort(s);
    expect(s.aborted).toBe(true);
    expect(s.finished).toBe(true);
    expect(s.results).toEqual(['SUCCESS']);
  });

  it('サマリー: n成功 / m失敗 / 残り件数', () => {
    let s = initBatchPrint();
    s = batchPrintNext(s, 5, 'SUCCESS');
    s = batchPrintNext(s, 5, 'FAILED');
    s = batchPrintNext(s, 5, 'SUCCESS');
    s = batchPrintAbort(s);
    expect(summarizeBatchPrint(s, 5)).toEqual({ success: 2, failed: 1, remaining: 2 });
  });

  it('サマリー: 全件成功', () => {
    let s = initBatchPrint();
    s = batchPrintNext(s, 2, 'SUCCESS');
    s = batchPrintNext(s, 2, 'SUCCESS');
    expect(summarizeBatchPrint(s, 2)).toEqual({ success: 2, failed: 0, remaining: 0 });
  });
});

describe('createReentryGuard — 確認ボタン連打（二重 advance）防止', () => {
  it('初期状態は busy でなく、tryEnter が成功する', () => {
    const g = createReentryGuard();
    expect(g.busy()).toBe(false);
    expect(g.tryEnter()).toBe(true);
    expect(g.busy()).toBe(true);
  });

  it('実行中の再 tryEnter は false（ダブルタップの 2 回目をスキップ）', () => {
    const g = createReentryGuard();
    expect(g.tryEnter()).toBe(true);
    expect(g.tryEnter()).toBe(false);
    expect(g.tryEnter()).toBe(false);
  });

  it('exit 後は再び tryEnter できる（次の伝票の確認）', () => {
    const g = createReentryGuard();
    g.tryEnter();
    g.exit();
    expect(g.busy()).toBe(false);
    expect(g.tryEnter()).toBe(true);
  });
});
