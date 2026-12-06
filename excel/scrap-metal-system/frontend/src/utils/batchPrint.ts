// ========== 連続印刷（バッチ印刷）状態遷移 ==========
// SettlementModal の精算後連続印刷で使用する純関数ロジック。
// UI から切り離して Vitest で検証する。

export type BatchPrintOutcome = 'SUCCESS' | 'FAILED';

export interface BatchPrintState {
  /** 次に処理する伝票のインデックス */
  index: number;
  /** 処理済み伝票の結果（順序どおり） */
  results: BatchPrintOutcome[];
  /** 中断された（残りは未処理のまま終了） */
  aborted: boolean;
  /** 全件処理済みまたは中断 */
  finished: boolean;
}

export function initBatchPrint(): BatchPrintState {
  return { index: 0, results: [], aborted: false, finished: false };
}

/** 現在の伝票の結果を記録して次へ進める。total 件処理し終えたら finished */
export function batchPrintNext(
  state: BatchPrintState,
  total: number,
  outcome: BatchPrintOutcome
): BatchPrintState {
  if (state.finished) return state;
  const results = [...state.results, outcome];
  const nextIndex = state.index + 1;
  return {
    index: nextIndex,
    results,
    aborted: false,
    finished: nextIndex >= total,
  };
}

/** 中断: 現在以降の伝票を処理せず終了する */
export function batchPrintAbort(state: BatchPrintState): BatchPrintState {
  return { ...state, aborted: true, finished: true };
}

export interface BatchPrintSummary {
  success: number;
  failed: number;
  /** 中断により未処理のまま残った件数 */
  remaining: number;
}

export function summarizeBatchPrint(state: BatchPrintState, total: number): BatchPrintSummary {
  const success = state.results.filter(r => r === 'SUCCESS').length;
  const failed = state.results.filter(r => r === 'FAILED').length;
  return { success, failed, remaining: Math.max(0, total - state.results.length) };
}

// ========== 再入ガード ==========
// BatchPrintRunner の確認ボタン連打対策: markPrinted / print-result の往復中に
// advance() が二重実行されると古い index のまま 2 歩進んでしまう。
// tryEnter が false の間は処理をスキップし、完了時に exit で解放する。

export interface ReentryGuard {
  /** 進入を試みる。すでに実行中なら false（呼び出し側は何もしない） */
  tryEnter(): boolean;
  /** 実行完了 — ガードを解放する（finally で必ず呼ぶこと） */
  exit(): void;
  /** 実行中か（ボタンの disabled 表示用） */
  busy(): boolean;
}

export function createReentryGuard(): ReentryGuard {
  let inFlight = false;
  return {
    tryEnter: () => {
      if (inFlight) return false;
      inFlight = true;
      return true;
    },
    exit: () => {
      inFlight = false;
    },
    busy: () => inFlight,
  };
}
