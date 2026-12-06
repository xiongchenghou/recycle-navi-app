import type { StrandedIntake, StrandedHandOverOutcome } from '../api/idDocuments';

/**
 * 宙に浮いた写しの拾い直し。**判断と文言はここだけ**（JSX に条件を書かない）。
 *
 * 背景: 2026-09-17〜18、受付の写しが顧客へ渡る経路が CHECK 制約で毎回落ち、
 * 本番に 19 件が宙に浮いたまま残った（V106 で修正）。直っても拾う道が無かった。
 */

/**
 * 🔴 押し切りの理由書の最短長。**後端 `StrandedIntake.REASON_MIN_LENGTH` と同値**。
 *
 * <p>ここが後端より短いと、画面が通した理由書を後端が黙って弾き
 * 「押したのに何も起きない」になる。逆に長いと、後端が受ける物を画面が拒む。
 * 二重定義なので `StrandedReasonLengthGuardTest`（後端）がこのファイルを読んで
 * 数字の一致を見ている —— 片方だけ直すと赤くなる。</p>
 */
export const FORCE_REASON_MIN_LENGTH = 10;

/**
 * 理由コードを i18n の鍵にする。**文言はここに書かない** ——
 * 大王が画面を中文に切り替えたとき、この一区画だけ日本語で残ると
 * 「一画面に一言語」の裁定（2026-09-17）を破る。
 *
 * @returns 対応する鍵。知らないコードなら null（呼び手はコードをそのまま出す ——
 *          黙って空欄にするより、読めないコードでも出すほうがまだ調べられる）
 */
export function strandedReasonKey(reason: string | undefined): string | null {
  if (!reason) return null;
  const known: Record<string, string> = {
    ALREADY_ATTACHED: 'counterDevice.stranded.reason.alreadyAttached',
    SHARED_DOCUMENT: 'counterDevice.stranded.reason.sharedDocument',
    NO_CUSTOMER: 'counterDevice.stranded.reason.noCustomer',
    NO_SESSION: 'counterDevice.stranded.reason.noSession',
    OCR_NOT_DONE: 'counterDevice.stranded.reason.ocrNotDone',
    SESSION_CANCELLED: 'counterDevice.stranded.reason.sessionCancelled',
    SESSION_EXPIRED: 'counterDevice.stranded.reason.sessionExpired',
    SESSION_SUSPENDED: 'counterDevice.stranded.reason.sessionSuspended',
  };
  return known[reason] ?? null;
}

/**
 * 最初に選んでおく行 ＝ **普通に渡せる物だけ**。
 *
 * <p>押し切れる行を既定で選ばない —— 押し切りは 1 件ずつ、理由を書いて
 * 意識してやる操作であって、まとめて流す物ではない。</p>
 */
export function defaultSelectedIds(rows: StrandedIntake[]): number[] {
  // 🔴 同じ証件が他の客にも在る行は**選ばない**（2026-09-19）。
  //    2026-09-19 の本番で、同一人物の証件 26 件が 9 人の客にぶら下がり、
  //    その 7 件が 6 人の実在客へ渡されようとしていた。既定で選ばれていたら押されていた。
  return rows.filter((r) => r.canHandOver && !r.sharedWithOtherCustomers).map((r) => r.intakeId);
}

/** 画面の見出しに出す件数。**拾えない物も母数に入れる**（黙って消さない） */
export interface StrandedCounts {
  total: number;
  pickable: number;
  forceable: number;
  /** 同じ証件が複数の客に跨っている行の数（重なりうるので合計には足さない） */
  shared: number;
  blocked: number;
}

export function countStranded(rows: StrandedIntake[]): StrandedCounts {
  const pickable = rows.filter((r) => r.canHandOver && !r.sharedWithOtherCustomers).length;
  const forceable = rows.filter((r) => !r.canHandOver && r.canForce).length;
  return {
    total: rows.length,
    pickable,
    forceable,
    shared: rows.filter((r) => r.sharedWithOtherCustomers).length,
    blocked: rows.length - pickable - forceable,
  };
}

/** 理由書が押し切りに足りているか（空白で水増ししても通らない） */
export function forceReasonIsEnough(text: string | undefined): boolean {
  return (text ?? '').trim().length >= FORCE_REASON_MIN_LENGTH;
}

/** 「渡す」ボタンを押せるか */
export function canSubmitHandOver(selectedIds: number[], busy: boolean): boolean {
  return !busy && selectedIds.length > 0;
}

/** 押し切りボタンを押せるか */
export function canSubmitForce(reason: string | undefined, busy: boolean): boolean {
  return !busy && forceReasonIsEnough(reason);
}

/**
 * 結果の要約。**行ごとの結果を潰さない**ので、画面は各行に印を出せる。
 *
 * @returns 渡せた件数・押し切った件数・落ちた件数
 */
export interface HandOverTally {
  ok: number;
  forced: number;
  failed: number;
}

export function tallyOutcomes(outcomes: StrandedHandOverOutcome[]): HandOverTally {
  const ok = outcomes.filter((o) => o.ok).length;
  return {
    ok,
    forced: outcomes.filter((o) => o.ok && o.reason === 'FORCED').length,
    failed: outcomes.length - ok,
  };
}

/** 結果 1 行ぶんの鍵。押し切ったことを隠さない */
export function outcomeKey(outcome: StrandedHandOverOutcome): string {
  if (outcome.ok) {
    return outcome.reason === 'FORCED'
      ? 'counterDevice.stranded.outcome.forced'
      : 'counterDevice.stranded.outcome.ok';
  }
  return 'counterDevice.stranded.outcome.failed';
}
