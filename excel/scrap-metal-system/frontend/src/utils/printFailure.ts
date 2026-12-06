import axios from 'axios';
import { getApiErrorMessage } from '../api/client';
import type { TranslationKey } from '../i18n/types';
import { AgentPrintError } from './slipAgentPrint';
import { PrintWindowError } from './printWindowError';
import type { GroupSlip } from './slipContinuation';

/**
 * 開単の「印刷」が途中で落ちたとき、画面に何を言い、赤い「署名なしで強制印刷」を出すか（/evolve 段 1・2026-11-12）。
 *
 * <h2>🔴 なぜ要るか</h2>
 * <ul>
 *   <li><b>出口が無かった</b>（A1）: 受付・回収の読み込みで落ちると toast だけで、赤い強制印刷が出なかった。
 *       裁定 92「どの拦截にも強制印刷の出口」に反する。受付を読む段で落ちたのなら、受付を通さない強制印刷で刷れる。</li>
 *   <li><b>原因を呑んでいた</b>（A5）: 印刷画面が開かない・PDF が読めない・応答が来ない、の全部が
 *       「PDF生成に失敗しました」になっていた。直し方が違うので分けて言う。</li>
 * </ul>
 *
 * <p>PDF を作る段・紙を出す段で落ちたときは強制印刷を出さない —— 強制印刷も同じ PDF を通るので、
 * 押しても同じ所で落ちる（押しても刷れない釦は出口ではない・forcePrint.ts の {@code forcePrintDeadEnd} と同じ考え）。
 * そのときは「もう一度「印刷」」が出口で、それを言う。</p>
 */

/** どの段で落ちたか。reception＝受付・回収を読む段（強制印刷は通らない）／output＝PDF を取って紙を出す段 */
export type PrintFailureStage = 'reception' | 'output';

export interface PrintFailureNotice {
  /** toast に出す一文（画面の言語）。客の情報は入れない */
  text: string;
  /** 赤い「署名なしで強制印刷」を出すか（{@code setForcePrintBlocked(true)}） */
  offerForce: boolean;
  /** pcTrace の VALIDATION_BLOCK に残す符号（文面は残さない）。例 {@code print.fail.output.timeout} */
  traceKey: string;
}

/**
 * 印刷の要求ごとの待ちの上限（A3・2026-11-12）。
 *
 * <p>🔴 axios の既定は<b>無期限</b>（{@code api/client.ts} の create に timeout が無い）。応答が来ないと印刷も強制印刷も
 * 灰色のまま戻らず、出口は再読み込みしか無かった。上限で切れれば catch へ落ち、下の文と出口が出る。</p>
 *
 * <p>数字は本番の遅い側に余裕を足したもの: 受付の読み込みは 1.5 秒おきに読む軽い GET、印刷済みの記録は 1 行の更新。</p>
 */
export const PRINT_RECEPTION_TIMEOUT_MS = 15_000;
export const PRINT_MARK_TIMEOUT_MS = 20_000;
// PDF の上限（45 秒）は取り口の printSlipGroup が持つ（utils/printPdf.ts の PRINT_PDF_TIMEOUT_MS・取引履歴の再印刷も同じ）

/** axios の待ち切れ（timeout 指定で切れた）か */
export function isRequestTimeout(err: unknown): boolean {
  return axios.isAxiosError(err) && !err.response && (err.code === 'ECONNABORTED' || err.code === 'ETIMEDOUT');
}

type T = (key: TranslationKey, params?: Record<string, string | number>) => string;

export function printFailureNotice(
  err: unknown,
  opts: { stage: PrintFailureStage; forced: boolean },
  t: T,
): PrintFailureNotice {
  // 代理・宛先の変化は今までどおりの文（代理の理由は代理の言葉が一番正確）。強制印刷では救えない
  if (err instanceof AgentPrintError) {
    return {
      text: t(`slip.print.agent.${err.kind}` as TranslationKey) + (err.detail ? ` (${err.detail})` : ''),
      offerForce: false,
      traceKey: `print.fail.agent.${err.kind}`,
    };
  }
  if (opts.stage === 'reception') {
    const reason = isRequestTimeout(err) ? t('slip.print.fail.noResponse') : getApiErrorMessage(err, t('apiError.generic'));
    return {
      // 強制印刷の最中に落ちたのなら、もう一度強制印刷を出しても同じ —— そのときは釦を言わない
      text: t(opts.forced ? 'slip.print.fail.receptionForced' : 'slip.print.fail.reception', { reason }),
      offerForce: !opts.forced,
      traceKey: `print.fail.reception.${failureKind(err)}`,
    };
  }
  if (err instanceof PrintWindowError) {
    return { text: t(`slip.print.fail.window.${err.kind}` as TranslationKey), offerForce: false, traceKey: `print.fail.output.${err.kind}` };
  }
  if (isRequestTimeout(err)) {
    return { text: t('slip.print.fail.pdfTimeout'), offerForce: false, traceKey: 'print.fail.output.timeout' };
  }
  return {
    text: t('slip.print.fail.pdf', { reason: getApiErrorMessage(err, t('slip.print.pdfFailed')) }),
    offerForce: false,
    traceKey: `print.fail.output.${failureKind(err)}`,
  };
}

/** 符号だけ（文面・客の情報は残さない）: timeout / network / http{状態} / other */
function failureKind(err: unknown): string {
  if (isRequestTimeout(err)) return 'timeout';
  if (axios.isAxiosError(err)) {
    if (!err.response) return 'network';
    return `http${err.response.status}`;
  }
  return 'other';
}

/**
 * 「印刷成功」を押したのに印刷済みの記録（mark-printed）が届かなかった控え（A4・2026-11-12）。
 *
 * <p>🔴 前は確認の窓を閉じてから記録を送り、落ちたら toast「もう一度お試しください」だけだった。伝票は SAVED のまま、
 * 窓は閉じ、客の iPad も閉じ、印刷成功の報告（SUCCESS）も済み —— 残った唯一の釦「印刷」を押すと<b>紙がもう 1 枚出た</b>。
 * 控えを持って同じ窓を開き直し、「記録を送り直す」で記録だけを送る（紙は出ない・SUCCESS も回数も二度足さない）。
 * mark-printed は印刷済みの伝票へもう一度送っても何も変えない（後端 {@code markAsPrinted} が PRINTED/LEDGER_CONFIRMED で即返す）。</p>
 */
export interface PrintMarkRetry {
  slipId: number;
  printedGroup: GroupSlip[];
  wantLedger: boolean | null;
  wantSaleRecord: boolean | null;
  /** 届かなかった理由（画面の言語）。窓の 1 行目に出す */
  reason: string;
}

/** 開いている確認の窓が「記録だけ送り直す」窓か（控えの伝票と窓の伝票が同じとき） */
export function markRetryFor(retry: PrintMarkRetry | null, confirmSlipId: number | null): PrintMarkRetry | null {
  return retry && confirmSlipId != null && retry.slipId === confirmSlipId ? retry : null;
}

/** 印刷済みの記録が届かなかった理由（窓の 1 行目）。応答が来ないときは「応答がありません」と言う（汎用の「もう一度お試しください」にしない） */
export function markFailureReason(err: unknown, t: T): string {
  return isRequestTimeout(err) ? t('slip.print.fail.noResponse') : getApiErrorMessage(err, t('apiError.generic'));
}
