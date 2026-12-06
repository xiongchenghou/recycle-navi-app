import type { AgentConfig } from '../config';
import type { Logger } from '../log';
import { API_BACKOFF, backoffDelay } from '../util/backoff';
import type {
  ApiResult,
  JobFailRequest,
  JobResultRequest,
  JobResultResponse,
  PollRequest,
  PollResponse,
  PrintResultRequest,
  ProgressRequest,
  ProgressResponse,
  SlipPrintValidity,
} from './types';

/**
 * クラウド API への唯一の出口。**例外を投げない** — 期待できる失敗は
 * 判別可能な戻り値にして返す（呼び出しループが try/catch だらけになるのを防ぐ）。
 *
 * TLS: ここは素の `fetch` を使う ＝ **証明書検証は既定のまま**。
 * 自己署名の LAN 機器向けの `rejectUnauthorized:false` は `net/lanHttp.ts` にしか無い（R12）。
 *
 * 再試行の置き場所:
 *   - poll / progress / fail … ここで再試行する（何度送っても害が無い）
 *   - result / print-result … **再試行しない**。スキャン済みの画像を捨てないための
 *     予算管理は runner が持っており、二重にループさせると予算計算が壊れる。
 */
export interface ApiClient {
  poll(req: PollRequest): Promise<ApiResult<PollResponse>>;
  progress(jobId: number, req: ProgressRequest): Promise<ApiResult<ProgressResponse>>;
  result(jobId: number, req: JobResultRequest): Promise<ApiResult<JobResultResponse>>;
  printResult(jobId: number, req: PrintResultRequest): Promise<ApiResult<null>>;
  fail(jobId: number, req: JobFailRequest): Promise<ApiResult<null>>;
  slipPdf?(jobId: number): Promise<ApiResult<Buffer>>;
  slipPrintValidity?(jobId: number): Promise<ApiResult<SlipPrintValidity>>;
  slipPrintResult?(jobId: number, req: PrintResultRequest): Promise<ApiResult<null>>;
}

export interface ApiClientDeps {
  config: AgentConfig;
  logger: Logger;
  sleep: (ms: number) => Promise<void>;
  now?: () => number;
  fetchImpl?: typeof fetch;
}

const FORBIDDEN_LOG_WINDOW_MS = 5 * 60 * 1000;
const RETRY_ATTEMPTS = 3;

/**
 * `Retry-After` の上限。
 *
 * 🔴 サーバーの言い値をそのまま守ると、WAF や nginx の 503 が付けてくる
 * `Retry-After: 3600` で **代理が1時間黙る**。しかも失敗ログは5分の窓で
 * 間引いてあるので、黙ったこと自体がログに出ない ＝ 静かに死ぬ。
 * 画面のオフライン判定は 30 秒なので、1分を超えて待つ意味はどのみち無い。
 */
export const MAX_RETRY_AFTER_MS = 60_000;

/**
 * poll だけに許す長い待ち。
 *
 * 🔴 サーバーは仕事が無いとき **最大 25 秒**応答を持ったまま待つ（長ポーリング）。
 * 既定の `HTTP_TIMEOUT_MS`（10 秒）のままだと、**空振りのたびに代理が自分で接続を切り**、
 * timeout → 3 回の再試行 → 巡回のバックオフへ落ちる ＝ 速くするための仕掛けが
 * そのまま「サーバーが落ちている」ように見える。
 *
 * 35 秒 = サーバーの待ち 25 秒 + 往復と後端の余裕 10 秒。
 * `.env` の鍵にしていないのは、**サーバー側の待ち時間と対で決まる値**だから ——
 * 現場が片方だけ動かせると、動かした瞬間に上の壊れ方に戻る。
 */
export const POLL_TIMEOUT_MS = 35_000;

/**
 * poll に使う待ち時間。`HTTP_TIMEOUT_MS` をこれより長く設定している環境
 * （遅い回線用に伸ばした等）は、その値を尊重する。
 */
export function pollTimeoutMs(httpTimeoutMs: number): number {
  return Math.max(httpTimeoutMs, POLL_TIMEOUT_MS);
}

export function createApiClient(deps: ApiClientDeps): ApiClient {
  const { config, logger, sleep } = deps;
  const now = deps.now ?? Date.now;
  const doFetch = deps.fetchImpl ?? fetch;
  let lastForbiddenLoggedAt = Number.NEGATIVE_INFINITY;

  async function once<T>(path: string, body: unknown, timeoutMs: number): Promise<ApiResult<T>> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await doFetch(config.apiUrl(path), {
        method: 'POST',
        // 本機テスト後端から本番へ転送しない。共有鍵も別の宛先へ送らない。
        redirect: 'manual',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...config.authHeaders(),
          'X-Scanner-Agent-Id': config.agentId,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const text = await res.text();

      if (res.status === 403) {
        // 鍵違い / チャネル閉鎖。毎 poll 出すと1分で 40 行になるので窓で間引く。
        if (now() - lastForbiddenLoggedAt >= FORBIDDEN_LOG_WINDOW_MS) {
          lastForbiddenLoggedAt = now();
          logger.error('agent_channel_forbidden', {
            path,
            hint: '.env の SCANNER_AGENT_KEY とサーバー側の値が一致しているか確認してください',
          });
        }
        return { ok: false, status: 403, kind: 'http', retryable: false, body: clip(text) };
      }

      if (!res.ok) {
        const asked = parseRetryAfter(res.headers.get('retry-after'));
        // 言い値は上限で切る。切ったことは必ず記録する — さもないと
        //「なぜか代理が黙っている」だけが残り、原因がどこにも出ない。
        let retryAfterMs = asked;
        if (asked !== undefined && asked > MAX_RETRY_AFTER_MS) {
          retryAfterMs = MAX_RETRY_AFTER_MS;
          logger.warn('retry_after_clamped', {
            path,
            status: res.status,
            askedMs: asked,
            usedMs: MAX_RETRY_AFTER_MS,
          });
        }
        const retryable = res.status >= 500 || res.status === 429;
        return {
          ok: false,
          status: res.status,
          kind: 'http',
          retryable,
          body: clip(text),
          ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
        };
      }

      if (text.trim() === '') return { ok: true, status: res.status, data: null as T };
      try {
        return { ok: true, status: res.status, data: JSON.parse(text) as T };
      } catch {
        return { ok: false, status: res.status, kind: 'protocol', retryable: false, body: clip(text) };
      }
    } catch (e) {
      const aborted = controller.signal.aborted;
      return {
        ok: false,
        status: 0,
        kind: aborted ? 'timeout' : 'network',
        retryable: true,
        body: aborted ? `timeout after ${timeoutMs}ms` : errText(e),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async function withRetry<T>(path: string, body: unknown, timeoutMs: number): Promise<ApiResult<T>> {
    let last: ApiResult<T> | undefined;
    for (let attempt = 0; attempt < RETRY_ATTEMPTS; attempt++) {
      last = await once<T>(path, body, timeoutMs);
      if (last.ok || !last.retryable) return last;
      if (attempt === RETRY_ATTEMPTS - 1) break;
      const wait = last.retryAfterMs ?? backoffDelay(attempt, API_BACKOFF);
      await sleep(wait);
    }
    // RETRY_ATTEMPTS >= 1 なので last は必ず入っている。
    return last as ApiResult<T>;
  }

  return {
    poll: (req) =>
      withRetry<PollResponse>('/scanner-agent/poll', req, pollTimeoutMs(config.httpTimeoutMs)),
    progress: (jobId, req) =>
      withRetry<ProgressResponse>(`/scanner-agent/jobs/${jobId}/progress`, req, config.httpTimeoutMs),
    fail: (jobId, req) => withRetry<null>(`/scanner-agent/jobs/${jobId}/fail`, req, config.httpTimeoutMs),
    result: (jobId, req) =>
      once<JobResultResponse>(`/scanner-agent/jobs/${jobId}/result`, req, config.uploadTimeoutMs),
    printResult: (jobId, req) =>
      once<null>(`/scanner-agent/jobs/${jobId}/print-result`, req, config.httpTimeoutMs),
    slipPrintResult: (jobId, req) =>
      once<null>(`/scanner-agent/jobs/slip-print/${jobId}/print-result`, { ...req, agentId: config.agentId }, config.httpTimeoutMs),
    async slipPrintValidity(jobId) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), config.httpTimeoutMs);
      try {
        const res = await doFetch(config.apiUrl(`/scanner-agent/jobs/slip-print/${jobId}/validity`), {
          method: 'GET', redirect: 'error', signal: controller.signal,
          headers: { ...config.authHeaders(), 'X-Scanner-Agent-Id': config.agentId,
            Accept: 'application/json', 'Cache-Control': 'no-store' },
        });
        if (!res.ok) return { ok: false, status: res.status, kind: 'http', retryable: false };
        const data = await res.json() as Partial<SlipPrintValidity>;
        if (typeof data.expiresAt !== 'string' || typeof data.serverTime !== 'string'
          || !Number.isFinite(Date.parse(data.expiresAt)) || !Number.isFinite(Date.parse(data.serverTime))) {
          return { ok: false, status: res.status, kind: 'protocol', retryable: false };
        }
        return { ok: true, status: res.status, data: data as SlipPrintValidity };
      } catch {
        return { ok: false, status: 0, kind: controller.signal.aborted ? 'timeout' : 'network', retryable: false };
      } finally { clearTimeout(timer); }
    },
    async slipPdf(jobId) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), config.uploadTimeoutMs);
      try {
        const res = await doFetch(config.apiUrl(`/scanner-agent/jobs/slip-print/${jobId}/pdf`), {
          method: 'GET', redirect: 'error', signal: controller.signal,
          headers: { ...config.authHeaders(), 'X-Scanner-Agent-Id': config.agentId, Accept: 'application/pdf' },
        });
        if (!res.ok || !res.body) return { ok: false, status: res.status, kind: 'http', retryable: false };
        if (!res.headers.get('content-type')?.startsWith('application/pdf')) {
          return { ok: false, status: res.status, kind: 'protocol', retryable: false };
        }
        const reader = res.body.getReader();
        const chunks: Buffer[] = [];
        let size = 0;
        while (true) {
          const part = await reader.read();
          if (part.done) break;
          size += part.value.byteLength;
          if (size > 20 * 1024 * 1024) { await reader.cancel(); throw new Error('PDF size limit'); }
          chunks.push(Buffer.from(part.value));
        }
        return { ok: true, status: res.status, data: Buffer.concat(chunks) };
      } catch {
        return { ok: false, status: 0, kind: controller.signal.aborted ? 'timeout' : 'network', retryable: false };
      } finally { clearTimeout(timer); }
    },
  };
}

/** `Retry-After` は秒数か HTTP-date。読めなければ undefined。 */
export function parseRetryAfter(header: string | null): number | undefined {
  if (header === null) return undefined;
  const secs = Number(header.trim());
  if (Number.isFinite(secs) && secs >= 0) return Math.round(secs * 1000);
  const at = Date.parse(header);
  if (Number.isFinite(at)) return Math.max(0, at - Date.now());
  return undefined;
}

function clip(s: string): string {
  return s.length > 300 ? `${s.slice(0, 300)}…` : s;
}

function errText(e: unknown): string {
  if (e instanceof Error) return e.message;
  return String(e);
}
