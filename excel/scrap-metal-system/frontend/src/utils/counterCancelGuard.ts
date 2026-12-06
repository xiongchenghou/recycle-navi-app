/**
 * 🔴 操作員が取り消した受付の保存を続けない（2026-11-25 本番 単 104037）。
 *
 * <p>店の回線が 1 分切れ、「印刷・記入」の保存が受付の読みで待っている間に操作員が受付を取り消した。
 * 回線が戻ると取消も保存も通り、<b>取り消した後に伝票が 1 枚できた</b>（作り直した 104038 と同じ中身が 2 枚）。
 * 取消は「収下した受付」の覚えも残していたので、その伝票は存在しない受付へ結ぼうとして印刷も止まった。</p>
 */
export type CounterCancelPhase = 'start' | 'done' | 'failed';

/** 取消を押した（送った）受付の帳簿。送れなかった取消は無かったことにする（受付は生きている） */
export function counterCancelMarked(marked: ReadonlySet<string>, sessionId: string, phase: CounterCancelPhase): Set<string> {
  const next = new Set(marked);
  if (phase === 'failed') next.delete(sessionId);
  else next.add(sessionId);
  return next;
}

/** この保存は取り消した受付の番で始まっていた → 伝票・顧客を作らずに止める（受付なしの保存は止めない） */
export function counterCancelStopsSave(marked: ReadonlySet<string>, saveReceiptId: string | null | undefined): boolean {
  return saveReceiptId != null && marked.has(saveReceiptId);
}

/** 取消が通った受付を「収下した受付」として覚えたままにしない（もう二度と結べない） */
export function counterCancelReleasesPointer(sessionId: string, phase: CounterCancelPhase, collectedId: string | null): boolean {
  return phase === 'done' && collectedId === sessionId;
}

/**
 * もう送った保存の応答は、この受付の番のままか。受付が<b>取り消されて無くなっただけ</b>なら、届いた伝票はこの標签のもの ——
 * 捨てると画面は未保存のまま残り、もう一度押した時に 2 枚目ができる。別の受付に替わっていたら当てない
 */
export function counterSaveStillOwnsReceipt(marked: ReadonlySet<string>, saveReceiptId: string | null | undefined, currentId: string | null | undefined): boolean {
  if ((currentId ?? null) === (saveReceiptId ?? null)) return true;
  return currentId == null && counterCancelStopsSave(marked, saveReceiptId);
}
