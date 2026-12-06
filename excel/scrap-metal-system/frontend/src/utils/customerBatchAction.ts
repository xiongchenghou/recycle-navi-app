import type { CustomerBatchAction, CustomerBatchItem, CustomerBatchResult, CustomerDeleteWarning } from '../api/customers';

/**
 * 顧客の一括「隠す／戻す／削除」の下見（dryRun）を確認画面の形に分ける（大王 2026-10-22 客户页大改 PR2）。
 * 判定は後端（CustomerBatchActionService）。ここは返ってきた 1 人ずつの結果を並べ替えるだけ。
 */
export interface BatchPreview {
  /** 押せば処理される人（WOULD_DO） */
  actionable: CustomerBatchItem[];
  /** 止められた・居ない・失敗した人（理由つきで見せる） */
  refused: CustomerBatchItem[];
  /** 既にその状態の人（隠す済みを隠す等）。何もしないので数だけ */
  unchanged: number;
  /** 「代わりに隠す」に回せる人（削除の下見で、居ない人以外） */
  hideInstead: number[];
}

export function splitBatchPreview(result: CustomerBatchResult): BatchPreview {
  const actionable: CustomerBatchItem[] = [];
  const refused: CustomerBatchItem[] = [];
  let unchanged = 0;
  for (const item of result.results) {
    if (item.outcome === 'WOULD_DO' || item.outcome === 'DONE') actionable.push(item);
    else if (item.outcome === 'UNCHANGED') unchanged += 1;
    else refused.push(item);
  }
  const hideInstead = result.action === 'DELETE'
    ? result.results.filter(item => item.outcome !== 'NOT_FOUND').map(item => item.id)
    : [];
  return { actionable, refused, unchanged, hideInstead };
}

/** 理由の文言キー。BLOCKED は理由ごと、それ以外は結果そのもの */
export function refusedReasonKey(item: CustomerBatchItem):
  `customerBatch.reason.${'CORPORATE' | 'NOT_FOUND' | 'FAILED'}` {
  if (item.outcome === 'BLOCKED' && item.reason) return `customerBatch.reason.${item.reason}`;
  return item.outcome === 'NOT_FOUND' ? 'customerBatch.reason.NOT_FOUND' : 'customerBatch.reason.FAILED';
}

const DELETE_WARNING_ORDER: CustomerDeleteWarning[] = ['ID_RETENTION', 'VISIT_VERIFICATION', 'OUTSTANDING', 'INVOICES'];

/**
 * 削除の注意を「何が・何人」に畳む（大王 2026-11-02「你可以提醒，但是不能让我无法删除」）。
 * 削除は止めないので、消せる人（actionable）の注意だけを固定の順で数える。注意の無い事柄は出さない。
 */
export function deleteWarningSummary(items: CustomerBatchItem[]): { warning: CustomerDeleteWarning; count: number }[] {
  return DELETE_WARNING_ORDER
    .map(warning => ({ warning, count: items.filter(item => item.warnings?.includes(warning)).length }))
    .filter(entry => entry.count > 0);
}

export function deleteWarningKey(warning: CustomerDeleteWarning): `customerBatch.warn.${CustomerDeleteWarning}` {
  return `customerBatch.warn.${warning}`;
}

/** 候補一覧の削除確認行で、下見（dryRun）から取った注意。warnings=null は取れなかった（削除は止めない） */
export interface DeleteConfirmPreview { id: number; warnings: CustomerDeleteWarning[] | null }

export type DeleteConfirmNotice =
  | { kind: 'checking' }
  | { kind: 'warnings'; warnings: CustomerDeleteWarning[] }
  | { kind: 'none' };

/**
 * 削除確認行の予約枠に何を出すか。下見がまだ／別の客の物なら「確かめ中」、取れなかった・注意なしは何も出さない
 * （取れないからといって削除を止めない・大王 2026-11-02）。
 */
export function deleteConfirmNotice(customerId: number, preview: DeleteConfirmPreview | null): DeleteConfirmNotice {
  if (!preview || preview.id !== customerId) return { kind: 'checking' };
  if (!preview.warnings || preview.warnings.length === 0) return { kind: 'none' };
  return { kind: 'warnings', warnings: preview.warnings };
}

/** 実行の結果: 処理した人数と、できなかった人数（既にその状態は数えない） */
export function batchOutcomeCounts(result: CustomerBatchResult): { done: number; refused: number } {
  const done = result.counts.DONE ?? 0;
  const refused = (result.counts.BLOCKED ?? 0) + (result.counts.NOT_FOUND ?? 0) + (result.counts.FAILED ?? 0);
  return { done, refused };
}

/** 一覧の状態（通常／隠した顧客）ごとに一括操作で出す「隠す」系の操作 */
export function hideActionFor(showingHidden: boolean): Extract<CustomerBatchAction, 'HIDE' | 'UNHIDE'> {
  return showingHidden ? 'UNHIDE' : 'HIDE';
}
