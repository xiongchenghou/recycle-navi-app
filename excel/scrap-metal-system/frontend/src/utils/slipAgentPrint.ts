import { scannerAgentApi } from '../api/idDocuments';
import { slipApi, type SlipAgentPrintJob } from '../api/slips';
import { newClientRequestKey } from './requestKey';

export type AgentPrintErrorKind = 'unknownAgent' | 'failed' | 'expired' | 'unknownResult' | 'contextChanged' | 'notSent' | 'detailsPending';
export class AgentPrintError extends Error {
  constructor(public readonly kind: AgentPrintErrorKind, public readonly detail?: string) {
    super(kind);
    this.name = 'AgentPrintError';
  }
}

export interface PrintViaAgentOptions {
  reprint: boolean;
  requestKey?: string;
  expectedDetailsRevision?: string;
  /** 印刷要求を送る直前にも宛先を確認する（保存や署名待ちの間に人が切り替えられる）。 */
  isCurrent: () => boolean;
  browserPrint: () => Promise<number[]>;
  onRoute: (route: 'agent' | 'browser') => void;
  /** 保存済み要求は再登録せず読み返す。ACCEPTED は紙の確認だけを開き直す。 */
  existingJob?: SlipAgentPrintJob;
  onJob?: (job: SlipAgentPrintJob) => void;
}
const POLL_MS = 1000;
/**
 * 期限はサーバの時計で決まる。この PC の時計が進んでいても早まって「結果不明」にしないよう、
 * 期限を過ぎてからもこれだけは読み直してサーバの判定（EXPIRED）を待つ（Claude 審査・新規 2）。
 */
const DEADLINE_GRACE_MS = 15_000;
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/**
 * 紙がプリンタへ<b>一枚も渡っていない</b>ことが確定している終わり方（Claude 審査 B2）。
 * このときだけ通常の印刷へ切り替えてよい —— 二重に刷られることは無い。
 * PRINT_REQUEST_EXPIRED＝代理が一度も引き取らなかった／AGENT_BUSY＝引き取ったが即座に断った／
 * SLIP_PRINT_NOT_SENT＝検証・PDF 取得・変換で止まり、プリンタへ渡す前だった。
 */
export function agentPrintNeverSent(job: Pick<SlipAgentPrintJob, 'status' | 'printError'>): boolean {
  return (job.status === 'EXPIRED' && job.printError === 'PRINT_REQUEST_EXPIRED')
    || (job.status === 'FAILED' && (job.printError === 'AGENT_BUSY' || job.printError === 'SLIP_PRINT_NOT_SENT'));
}

/**
 * 紙が出たかどうか<b>分からない</b>終わり方（③）。自動では刷り直さず、確認の画面で人に選ばせる。
 * notSent（出ていないと確定）・contextChanged（宛先が替わった）・unknownAgent（依頼前）は含めない。
 */
export function agentPrintOutcomeUnknown(error: unknown): error is AgentPrintError {
  return error instanceof AgentPrintError
    && (error.kind === 'unknownResult' || error.kind === 'failed' || error.kind === 'expired');
}

function completed(job: SlipAgentPrintJob): void {
  if (agentPrintNeverSent(job)) throw new AgentPrintError('notSent', job.printError);
  if (job.status === 'FAILED') throw new AgentPrintError('failed', job.printError);
  if (job.status === 'EXPIRED') throw new AgentPrintError('expired', job.printError);
}

/**
 * 印刷の依頼を<b>作る前</b>に後端が断る 409（{@code SlipAgentPrintJobService.request} の明細の門）。
 * 🔴 2026-11-25 本番: ここを「結果不明」に混ぜていたので、一枚も送っていないのに
 * 「已发给打印代理，但无法确认是否出纸」と出て、店員はプリンタを疑った。
 */
const DETAILS_GATE_CODES: ReadonlySet<string> = new Set(['DETAILS_REVISION_CONFLICT', 'COUNTER_DETAILS_UNCONFIRMED']);

/** 後端が名指しした 409 の code。409 以外・code の無い 409 は null（＝届いたか分からない側に倒す） */
function conflictCode(error: unknown): string | null {
  const response = (error as { response?: { status?: unknown; data?: unknown } } | null | undefined)?.response;
  if (response?.status !== 409) return null;
  const code = (response.data as { code?: unknown } | null | undefined)?.code;
  return typeof code === 'string' ? code : null;
}

/**
 * 明示的な代理不在/未対応だけ browser へ。一旦登记した要求・通信結果不明は補打しない。
 * ACCEPTED は代理が送った印に過ぎず、printed_at/記帳には触れない。
 */
export async function printViaAgent(slipId: number, options: PrintViaAgentOptions)
  : Promise<{ route: 'agent' | 'browser'; slipIds: number[] }> {
  if (!options.isCurrent()) throw new AgentPrintError('contextChanged');
  if (options.existingJob) {
    options.onRoute('agent');
    let job = options.existingJob;
    // キャッシュの期限が過ぎても、実際には既に送信済みかもしれない。まず同じ job を読む。
    try { job = (await slipApi.getAgentPrint(slipId, job.jobId)).data; }
    catch { throw new AgentPrintError('unknownResult'); }
    return withBrowserFallback(pollAgentPrint(slipId, job, options.onJob), options);
  }
  let status;
  try { status = (await scannerAgentApi.status()).data; }
  catch { status = undefined; }
  if (!options.isCurrent()) throw new AgentPrintError('contextChanged');
  // ① 依頼を作る前に「使える」と確かめられなければ（離線・未対応・状態が読めない）、依頼は作らずブラウザーで刷る。
  //    まだ何も送っていないので二重にはならない。止めて人に調べさせると営業が止まる（大王 2026-10-13・総司令）
  if (status?.online !== true || status.slipPrintSupported !== true) {
    options.onRoute('browser');
    return { route: 'browser', slipIds: await options.browserPrint() };
  }
  options.onRoute('agent');
  let job: SlipAgentPrintJob;
  try {
    job = (await slipApi.requestAgentPrint(slipId, {
      reprint: options.reprint,
      requestKey: options.requestKey ?? newClientRequestKey(),
      ...(options.expectedDetailsRevision ? { expectedDetailsRevision: options.expectedDetailsRevision } : {}),
    })).data;
  } catch (error) {
    const code = conflictCode(error);
    // この専用の 409 は後端が「未入隊」を保証する。一般の 409 は含めない。
    if (code === 'PRINT_AGENT_NOT_READY') {
      if (!options.isCurrent()) throw new AgentPrintError('contextChanged');
      options.onRoute('browser');
      return { route: 'browser', slipIds: await options.browserPrint() };
    }
    // 明細の門で断られた（依頼を作る前）。紙は出ていないので「代理へ送った・出たか分からない」と言わない。
    // 門で止まったのだから通常の印刷へも切り替えない（確認と違う紙を出さない）
    if (code !== null && DETAILS_GATE_CODES.has(code)) throw new AgentPrintError('detailsPending');
    // 失敗に見えても要求が保存済みかもしれない。自動の再登録・browser補打を禁止。
    throw new AgentPrintError('unknownResult');
  }
  return withBrowserFallback(pollAgentPrint(slipId, job, options.onJob), options);
}

/** 紙が一枚も出ていないと確定した依頼だけ、通常の印刷へ切り替える（Claude 審査 B2）。宛先が替わっていれば切り替えない */
async function withBrowserFallback(agent: Promise<{ route: 'agent'; slipIds: number[] }>, options: PrintViaAgentOptions)
  : Promise<{ route: 'agent' | 'browser'; slipIds: number[] }> {
  try {
    return await agent;
  } catch (error) {
    if (!(error instanceof AgentPrintError) || error.kind !== 'notSent') throw error;
    if (!options.isCurrent()) throw new AgentPrintError('contextChanged');
    options.onRoute('browser');
    return { route: 'browser', slipIds: await options.browserPrint() };
  }
}

async function pollAgentPrint(slipId: number, initialJob: SlipAgentPrintJob,
  onJob?: PrintViaAgentOptions['onJob']): Promise<{ route: 'agent'; slipIds: number[] }> {
  let job = initialJob;
  onJob?.(job);
  while (job.status !== 'ACCEPTED') {
    completed(job);
    const deadline = job.expiresAt ? Date.parse(job.expiresAt) : NaN;
    // 领取時に期限が延びるため、初回の時刻や固定 60 秒で打ち切らない。
    if (!Number.isFinite(deadline) || Date.now() >= deadline + DEADLINE_GRACE_MS) throw new AgentPrintError('unknownResult');
    await wait(Math.max(1, Math.min(POLL_MS, deadline + DEADLINE_GRACE_MS - Date.now())));
    try { job = (await slipApi.getAgentPrint(slipId, job.jobId)).data; }
    catch { throw new AgentPrintError('unknownResult'); }
    onJob?.(job);
  }
  return { route: 'agent', slipIds: job.slipIds };
}
