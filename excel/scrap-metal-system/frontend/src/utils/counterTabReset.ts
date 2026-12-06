import type { CounterSession } from '../api/counter';

/** 受け取ったが、まだどの伝票にも結び付いていない受付か */
function collectedButUnattached(s: CounterSession): boolean {
  return Boolean(s.collectedAt) && s.slipId == null;
}

/**
 * 🔴 伝票を消した（「新規」・リセット）後、タブに残っている受付をどうするか（0 の決定 2026-09-27・A の査読 #416）。
 *
 * <ul>
 *   <li>{@code RELEASE} … 受け取ったが結び付いていない ＝ 前の客の署名・証件・申告。<b>タブから放す</b>（後端の記録は残す）——
 *       残すと次に保存した伝票（次の客）へ結び付く。再読込で戻っても来る（受付の復元が受け取り済みも返すため）</li>
 *   <li>{@code FORGET} … 受け取って伝票に結び付き済み。画面からだけ外す</li>
 *   <li>{@code KEEP} … まだ客が触っている受付。消さない（客の前で受付を失わせない）</li>
 * </ul>
 */
export function counterAfterSlipReset(s: CounterSession | null): 'RELEASE' | 'FORGET' | 'KEEP' {
  if (!s || !s.collectedAt) return 'KEEP';
  return collectedButUnattached(s) ? 'RELEASE' : 'FORGET';
}

/**
 * 拆単の「元へ戻す」で明細が変わった元のタブ（第三節 12 条）。署名は使えないので、受け取る前でも残さない
 * （{@code KEEP} が無い＝新規とはここが違う。走っている受付の終わらせ方は `slipSplitReturn`）。
 */
export function counterAfterSplitReturn(s: CounterSession | null): 'RELEASE' | 'FORGET' {
  return s && collectedButUnattached(s) ? 'RELEASE' : 'FORGET';
}

/**
 * 🔴 再読込で戻った受付を「受け取った受付」として持つか（0 の決定 2026-09-27）。#389 で客が確認し終えると自動で
 * 受け取るので、「受け取った・伝票はまだ保存していない」の間に再読込すると、以前は受付が消え、保存しても
 * 署名・証件・申告が伝票に付かなかった。受け取り済みで結び付いていない受付は、保存で結び付けが走るように持つ。
 */
export function counterRestoredAsCollected(s: CounterSession): boolean {
  return collectedButUnattached(s);
}

/**
 * 🔴 再読込・再装着で戻った「受け取り済み・未結び付け」の受付が、<b>いまのタブの客のものか</b>
 * （2026-10-07 現場 1624：前の客 MOHAMMED の受付が、同じタブ ID のまま 1624 へ戻って署名ごと被さった）。
 * タブのリセットは同じ tabId を保つので、後端の tabId 検索は前の客の「収下済み未結び付け」を返し続ける。
 * 車号か顧客が<b>両方読めて食い違う</b>なら別の客の受付として扱い、タブへ戻さない（後端の記録は残す）。
 */
export function counterRestoredBelongsToTab(
  s: CounterSession,
  tab: { plateNo?: string | null; customerId?: number | null; counterResetAt?: number | null },
): boolean {
  if (!collectedButUnattached(s)) return true;
  // リセット後の空のタブ（車号も顧客も未定）でも前客を戻さない：リセットより前に収下した受付、または時刻が読めない受付は戻さない（fail-closed・P0 と同じ判据）
  if (tab.counterResetAt != null) {
    const collectedAt = Date.parse(s.collectedAt || '');
    if (!Number.isFinite(collectedAt) || collectedAt < tab.counterResetAt) return false;
  }
  const tabPlate = (tab.plateNo || '').trim();
  const sessionPlate = (s.plateNo || '').trim();
  if (tabPlate && sessionPlate && tabPlate !== sessionPlate) return false;
  if (tab.customerId != null && s.customerId != null && tab.customerId !== s.customerId) return false;
  return true;
}
