import type { StaleAfterSign, StaleAfterSignRow } from '../api/legalLedger';

/**
 * 署名後の台帳補い（`/legal-ledger/stale-after-sign`）の判断。画面は並べるだけ（並行窓口の作法 ⑦）。
 *
 * <p>台帳の行は伝票を保存した時点で書かれ、iPad の署名を結んだ直後にもう一度書き直される。
 * その書き直しが落ちた行は、本人確認の方法などが空のまま残る。この画面はその行を数え、
 * 管理者が確かめてから書き直す（大王 2026-11-14「做小画面，管理员自己点」・AI は押さない）。</p>
 */

/**
 * 「結んだ日がこの日以降」の既定。Web 伝票の商用開始日（2026-09-26）。
 *
 * <p>⚠️ 後端の既定（今日から 30 日前）に任せない。本番で見つかった 2 枚は 09-26 で、
 * 30 日の窓の外になり「0 枚」と出てしまう。これより前の結び付きは V124 が受付の更新時刻から写した物で、
 * 時刻が当てにならない（`SlipLegalLedgerService.STALE_AFTER_SIGN_FROM` の注）。</p>
 */
export const STALE_AFTER_SIGN_DEFAULT_FROM = '2026-09-26';

/** 結んだ時刻を「2026-09-26 10:05」に（秒以下は落とす）。読めなければ「—」 */
export function formatAttachedAt(iso: string | null | undefined): string {
  if (!iso) return '—';
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/.exec(iso);
  return m ? `${m[1]} ${m[2]}` : '—';
}

/** 一覧の行。旧い後端（rows が無い）でも番号だけは出す */
export function staleRows(r: StaleAfterSign | null): StaleAfterSignRow[] {
  if (!r) return [];
  if (r.rows) return r.rows;
  return r.slipNos.map((slipNo) => ({ slipNo, attachedAt: null }));
}

/**
 * 書き直す釦を押せるか。0 枚・数えている最中・書いている最中は押せない。
 *
 * <p>🔴 起点が空のとき、また<b>画面の起点と数えた起点が違う</b>ときも押せない ——
 * 確認窓は枚数しか言わないので、日付を消した／変えた直後に押すと見えていない日で書き直してしまう。</p>
 */
export function canRefreshStale(
  r: StaleAfterSign | null, busy: boolean, from: string, countedFrom: string | null,
): boolean {
  return !busy && from !== '' && from === countedFrom && r !== null && !r.applied && r.count > 0;
}

/** 一覧が上限（後端 200 行）で切れているか。切れていれば画面は「先頭 n 枚」と言う */
export function isStaleListTruncated(r: StaleAfterSign | null): boolean {
  if (!r) return false;
  const shown = staleRows(r).length;
  return (r.applied ? r.remaining : r.count) > shown;
}

export type StaleRefreshOutcome =
  | { kind: 'allDone'; rewritten: number }
  | { kind: 'partial'; rewritten: number; remaining: number };

/**
 * 書き直した結果。<b>残りが 0 かどうかだけ</b>で分ける ——
 * 「書き直した数＝対象の数」で判断すると、その間に別の行が当たった／外れたときに嘘を言う。
 */
export function staleRefreshOutcome(r: StaleAfterSign): StaleRefreshOutcome {
  if (r.remaining <= 0) return { kind: 'allDone', rewritten: r.rewritten };
  return { kind: 'partial', rewritten: r.rewritten, remaining: r.remaining };
}
