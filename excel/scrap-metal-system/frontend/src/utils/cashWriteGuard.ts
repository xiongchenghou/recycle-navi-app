// ========== 現金管理画面の「書き込み先の日付」判定（M6）==========
//
// 現金管理画面は日付状態を1組（date / dateTo / dateMode）しか持たない。
// 期間モード（今月・先月・今年・任意範囲）では date は「期間の開始日」であって
// 「記録先の日付」ではない。ここを取り違えると
//   ・費用が期間の初日（例: 8/1）に付く。先月表示中なら提出済みの税理士CSVが後から変わる
//   ・精算確定が期間初日の締め記録を黙って上書きする（確認なし・監査なし・取消不可）
// が起きる。
//
// そこで「表示の日付状態」から「書き込み先の日付」を導く関数をここに1つだけ置き、
// 定まらない場合は書けないことと、その理由を返す。
// 画面のボタンの活殺も、送信直前のガードも、確認ダイアログの対象日も、この結果だけを見る。

export type CashDateMode = 'single' | 'range';

export interface CashDateState {
  mode: CashDateMode;
  /** 単日モード: 対象日 / 期間モード: 期間の開始日（YYYY-MM-DD、未選択なら ''） */
  date: string;
  /** 期間モードの終了日（YYYY-MM-DD）。単日モードでは '' */
  dateTo: string;
}

export interface CashWriteBlock {
  /** 画面にそのまま出す理由。黙って disabled にしないための文言 */
  reason: string;
  /** 期間モード由来のときの表示用ラベル（例: '2026-08-01 〜 2026-08-31'）。それ以外は '' */
  rangeLabel: string;
}

export type CashWriteTarget =
  | { allowed: true; date: string; block: null }
  | { allowed: false; date: null; block: CashWriteBlock };

export const CASH_WRITE_BLOCK_RANGE =
  '期間（合計）表示中は記録できません。記録先の日付が1日に定まらないためです。';

export const CASH_WRITE_BLOCK_NO_DATE = '日付が選択されていないため記録できません。';

/**
 * 表示中の日付状態から、書き込み（入金・費用・精算確定）先の日付を決める。
 * 期間モードと日付未選択では書き込みを許さず、理由を返す。
 * 削除・記帳取消は対象行の id で効き日付の曖昧さが無いため、この関数の対象外。
 */
export function resolveCashWriteTarget(state: CashDateState): CashWriteTarget {
  if (!state.date) {
    return {
      allowed: false,
      date: null,
      block: { reason: CASH_WRITE_BLOCK_NO_DATE, rangeLabel: '' },
    };
  }
  if (state.mode === 'range') {
    return {
      allowed: false,
      date: null,
      block: {
        reason: CASH_WRITE_BLOCK_RANGE,
        rangeLabel: state.dateTo
          ? `${state.date} 〜 ${state.dateTo}`
          : `${state.date} 〜 （終了日未選択）`,
      },
    };
  }
  return { allowed: true, date: state.date, block: null };
}
