/**
 * 後端 `/store-agent/*`（V211〔仮番〕）との通信。形は後端 `StoreAgentService` の record の写し。
 * 🔴 端末の鍵は頭 `X-Store-Agent-Key` にだけ載せる。ログ・例外文には出さない。
 */
export interface EnrollResult { terminalId: string; name: string; terminalKey: string; rekeyed: boolean }
export interface AgentModule { enabled: boolean; settings: Record<string, string>; secrets: Record<string, string> }
export interface AgentConfig { terminalId: string; name: string; configRevision: number; modules: Record<string, AgentModule> }
export type LeaseState = 'ACTIVE' | 'STANDBY' | 'OFF';
export interface LeaseView { module: string; state: LeaseState; heldBy?: string | null }
export interface HeartbeatResult { configRevision: number; heartbeatSeconds: number; modules: LeaseView[] }
export interface ModuleStatus { state: string; message?: string }

/** 後端の言い分（鍵は含まない）。status 0 は届かなかった */
export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
  /** 鍵が効かない（作廃・別の PC へ移された）。鍵を捨てて登録の顔へ戻る */
  get keyRejected(): boolean {
    return this.status === 401;
  }
}

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export class StoreApi {
  constructor(private readonly base: string, private readonly doFetch: FetchLike = fetch, private readonly timeoutMs = 15_000) {}

  enroll(code: string, name: string): Promise<EnrollResult> {
    return this.call<EnrollResult>('POST', '/store-agent/enroll', null, { code, name });
  }

  config(key: string): Promise<AgentConfig> {
    return this.call<AgentConfig>('GET', '/store-agent/config', key);
  }

  heartbeat(key: string, agentVersion: string, modules: Record<string, ModuleStatus>): Promise<HeartbeatResult> {
    return this.call<HeartbeatResult>('POST', '/store-agent/heartbeat', key, { agentVersion, modules });
  }

  private async call<T>(method: string, path: string, key: string | null, body?: unknown): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let res: Response;
    try {
      res = await this.doFetch(`${this.base}${path}`, {
        method,
        redirect: 'error',
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(key ? { 'X-Store-Agent-Key': key } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch {
      throw new ApiError(0, controller.signal.aborted ? 'サーバーが応えません（時間切れ）' : 'サーバーにつながりません');
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) throw new ApiError(res.status, await messageOf(res));
    return (await res.json()) as T;
  }
}

async function messageOf(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as { message?: unknown; error?: unknown };
    const m = typeof data.message === 'string' ? data.message : typeof data.error === 'string' ? data.error : '';
    if (m) return m.slice(0, 200);
  } catch { /* 本文なし */ }
  return `サーバーが断りました（${res.status}）`;
}
