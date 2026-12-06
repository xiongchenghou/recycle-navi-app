/**
 * 取引履歴へ<b>リンクするときの唯一の出どころ</b>。
 *
 * <h3>なぜ 1 か所に寄せるのか</h3>
 * <p>他の画面からリンクで渡せるクエリは <b>`q` と `queue` だけ</b>
 * （ほかは取引履歴が自分で書く条件で、`encodeHistoryUrl` が正本）。それを知らずに
 * 「それらしい名前」で渡したリンクは、エラーも出さずに<b>今日の一覧へ落ちる</b>
 * ——押した人には「押しても何も起きない」ようにしか見えない。</p>
 *
 * <p>同じ事故はこのリポジトリで<b>3 回</b>起きている:</p>
 * <ul>
 *   <li>2026-09-01 全流程実測で `slipNo=` を渡していた経路が発覚（修正済み）</li>
 *   <li>同じ注意書きが `utils/salesRecords.ts` と `utils/cashLedgerPending.ts` に残っている</li>
 *   <li><b>それでも `PurchaseMatrixPage` の `?slipId=` は 2026-09-16 まで死んだまま</b>だった
 *       —— 注意書きは<b>その注意書きを読んだ人にしか効かない</b>。だから関数にする。</li>
 * </ul>
 *
 * <p>手書きの `'/history?...'` は `historyLinks.guard.test.ts` が禁じる。</p>
 */

export const HISTORY_PATH = '/history';

export type HistoryLink =
  /** 伝票番号で開く。全期間から 1 枚を引き当てる（取引履歴側が `range` を全期間へ倒す） */
  | { slipNo: number | string }
  /** 任意の検索語（車号・顧客名・伝票番号のいずれでも、取引履歴側が分詞する） */
  | { search: string }
  /** 補打キューを開いた状態で開く */
  | { queue: 'open' };

/**
 * 取引履歴への URL を組み立てる。
 *
 * <p>⚠️ 伝票番号が数として読めないときは<b>素の一覧</b>へ返す。`/history?q=NaN` を
 * 投げると「該当 0 件」の画面になり、壊れているのか本当に無いのか見分けがつかない。</p>
 */
export function buildHistoryUrl(link: HistoryLink): string {
  if ('queue' in link) return `${HISTORY_PATH}?queue=${encodeURIComponent(link.queue)}`;
  if ('search' in link) {
    const term = link.search.trim();
    return term ? `${HISTORY_PATH}?q=${encodeURIComponent(term)}` : HISTORY_PATH;
  }
  const n = typeof link.slipNo === 'number' ? link.slipNo : Number(link.slipNo);
  if (!Number.isFinite(n) || n <= 0) return HISTORY_PATH;
  return `${HISTORY_PATH}?q=${n}`;
}
