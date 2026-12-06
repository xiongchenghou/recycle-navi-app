/**
 * 預検12（SALE_NOT_IN_REPORT）の実行体 = 派生出荷の補完。画面から純粋部分を切り出したもの。
 *
 * <p>ここに置く理由は 1 つ — <b>「N件補完しました」を数え間違えない</b>こと。
 * 検出側 SQL は作廃済み出荷を「無い」と数えるので、作廃済み派生出荷しか持たない伝票が
 * 補完対象として現れる。しかし修復側は部分ユニーク索引 uk_shipment_slip_derived に
 * 阻まれて作れない。後端はそれを blocked として件数から外して返すので、
 * <b>画面も rows.length ではなく count を使う</b>。混ぜると「押すたび成功と言うのに
 * 売上記録CSVも預検12も変わらない」偽成功ループに戻る。</p>
 */
import type { TaxReportBackfillResult } from '../types';
import { formatYen } from './money';

type BackfillCopyKey =
  | 'taxReport.backfill.none'
  | 'taxReport.backfill.done'
  | 'taxReport.backfill.blocked'
  | 'taxReport.backfill.noneDone'
  | 'taxReport.backfill.partial';
type TaxReportTranslate = (key: BackfillCopyKey, params?: Record<string, string | number>) => string;

/** dryRun の結果をどう見せるか。'open' = 確認ダイアログ、'notice' = トーストだけ */
export type BackfillPreviewOutcome =
  | { action: 'open' }
  | { action: 'notice'; tone: 'info'; message: string };

export function backfillPreviewOutcome(r: TaxReportBackfillResult, t?: TaxReportTranslate): BackfillPreviewOutcome {
  // 補完できる対象が 0 でも、手動対応が要る行があれば必ず見せる
  // （握り潰すと「押しても何も起きない」に戻り、何が詰まっているのか判らなくなる）
  if (r.count === 0 && r.blockedCount === 0) {
    return { action: 'notice', tone: 'info', message: t ? t('taxReport.backfill.none') : '補完対象はありません（既に全て派生出荷を持っています）' };
  }
  return { action: 'open' };
}

/**
 * 実行時に後端へ添える「人が一覧で確認した伝票 ID」。
 * 後端は実行時に対象を引き直し、この集合と食い違えば 409 で止める。
 * blocked の行も含める — 後端が比べるのは対象集合そのもの（blocked も対象に入る）。
 */
export function confirmedSlipIds(r: TaxReportBackfillResult): number[] {
  return r.rows.map(row => row.slipId);
}

/** 実行結果 → トースト文言。成功数は count（blocked を含まない）だけを使う */
export function backfillDoneMessage(
  r: TaxReportBackfillResult,
  t?: TaxReportTranslate,
): { tone: 'success' | 'warning'; text: string } {
  const done = t
    ? t('taxReport.backfill.done', { count: r.count, amount: formatYen(r.totalAmount) })
    : `派生出荷を ${r.count}件 補完しました（合計 ${formatYen(r.totalAmount)}）`;
  if (r.blockedCount === 0) {
    return { tone: 'success', text: done };
  }
  const blocked = t
    ? t('taxReport.backfill.blocked', { count: r.blockedCount, amount: formatYen(r.blockedAmount) })
    : `${r.blockedCount}件は作廃済み出荷があるため補完できていません（要手動対応・${formatYen(r.blockedAmount)}）`;
  if (r.count === 0) {
    return { tone: 'warning', text: t ? t('taxReport.backfill.noneDone', { blocked }) : `補完できた伝票はありません。${blocked}` };
  }
  return { tone: 'warning', text: t ? t('taxReport.backfill.partial', { done, blocked }) : `${done}。${blocked}` };
}
