/**
 * エラー分類表。`POST /scanner-agent/jobs/{id}/fail` に載せるのは
 * **短いコード + 個人情報を含まない説明**だけ。顧客名・ファイルパスは絶対に載せない。
 */

export type AgentErrorCode =
  | 'scanner_unreachable'
  | 'scanner_busy'
  | 'cover_open'
  | 'adf_jam'
  | 'scan_timeout'
  | 'scanner_not_found'
  | 'region_not_honored'
  | 'card_not_found'
  | 'job_no_longer_current'
  | 'scan_too_late'
  | 'invalid_image'
  | 'image_too_large'
  | 'deadline_exceeded'
  | 'agent_busy'
  | 'protocol_error';

/**
 * リトライしてよいか。表は仕様書 §4.4 のまま。
 * `protocol_error` は仕様書の表に無い追加分 — 応答の XML/IPP が解釈できない場合に使う。
 * 同じ相手に投げ直しても同じ物が返るだけなのでリトライしない。
 */
export const RETRYABLE: Readonly<Record<AgentErrorCode, boolean>> = Object.freeze({
  scanner_unreachable: true,
  scanner_busy: true,
  cover_open: true,
  adf_jam: true,
  scan_timeout: true,
  scanner_not_found: false,
  region_not_honored: false,
  // 原稿台に何も載っていない。投げ直しても同じ空の台を読むだけなので再試行しない —
  // 直すのは人（札を置く）であって機械ではない。
  card_not_found: false,
  // 依頼が取り消された・失効した・消えた。やり直しても同じなので再試行しない
  job_no_longer_current: false,
  // 押してから時間が経ちすぎた。原稿台の中身が入れ替わっている前提で捨てる
  scan_too_late: false,
  invalid_image: false,
  image_too_large: false,
  deadline_exceeded: false,
  agent_busy: false,
  protocol_error: false,
});

export class AgentError extends Error {
  readonly code: AgentErrorCode;
  readonly retryable: boolean;
  /** 個人情報を含まない補足。`fail` の本文と、ログの detail に載る。 */
  readonly detail: string;

  constructor(code: AgentErrorCode, detail = '') {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'AgentError';
    this.code = code;
    this.retryable = RETRYABLE[code];
    this.detail = detail;
  }

  /** `POST /fail` の本文にそのまま入れる形。 */
  toFailBody(): string {
    return this.detail ? `${this.code}: ${this.detail}` : this.code;
  }
}

export function agentError(code: AgentErrorCode, detail = ''): AgentError {
  return new AgentError(code, detail);
}

export function isAgentError(e: unknown): e is AgentError {
  return e instanceof AgentError;
}

/** node のネットワーク例外から errno を取り出す（any を使わずに）。 */
function errnoOf(e: unknown): string | undefined {
  if (typeof e === 'object' && e !== null && 'code' in e) {
    const c = (e as { code: unknown }).code;
    if (typeof c === 'string') return c;
  }
  return undefined;
}

/**
 * LAN 側（スキャナ/プリンタ）の例外を分類する。
 * 分からないものは `scanner_unreachable`（リトライ可）へ倒す — 一時的な事象のほうが多く、
 * リトライ不能に倒すと復帰できる場面で人を呼ぶことになるため。
 */
export function classifyLanError(e: unknown, where: string): AgentError {
  if (isAgentError(e)) return e;
  const errno = errnoOf(e);
  switch (errno) {
    case 'ECONNREFUSED':
    case 'EHOSTUNREACH':
    case 'ENETUNREACH':
    case 'ENOTFOUND':
    case 'ECONNRESET':
    case 'EPIPE':
      return agentError('scanner_unreachable', `${where} ${errno}`);
    case 'ETIMEDOUT':
    case 'ABORT_ERR':
      return agentError('scan_timeout', `${where} ${errno}`);
    default:
      return agentError('scanner_unreachable', `${where} ${errno ?? 'unknown'}`);
  }
}
