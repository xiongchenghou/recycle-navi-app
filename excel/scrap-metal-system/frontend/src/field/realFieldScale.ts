/**
 * 外場の秤の口（{@code /field-agent/scale/wait}・{@code /take}・{@code /discard}・鍵は X-Field-Key）。中身は PC の {@code /scale} と同じ（後端 FieldScaleController）。
 * 鍵は配対の受領書から。まだ配対していなければ 0 番の失敗（待ちの輪は 3 秒あけて聞き直す）。
 * 後端に口が無い（app.field 未配布・秤の版より前）なら 404 → 待ちの輪は 5 分聞かない。
 */
import type { ScaleBoth, ScaleDiscardResult, ScaleSource, ScaleTakeResult, ScaleTakeTarget } from '../api/scale';
import type { ScaleFeed } from '../hooks/useScaleLive';

export class FieldScaleError extends Error {
  constructor(public readonly status: number) {
    super(`FIELD_SCALE_${status}`);
  }
}

export interface FieldScaleClient extends ScaleFeed {
  take(source: ScaleSource, seq: number, target: ScaleTakeTarget): Promise<ScaleTakeResult>;
  /** 鍵盤を閉じた・別の欄へ移った後に返事が来て入れなかった。古い組み立て（無い）なら返さない */
  discard?(source: ScaleSource, seq: number): Promise<ScaleDiscardResult>;
}

export function createFieldScaleClient(deps: {
  apiBaseUrl: string;
  /** 待ちは後端で最大 25 秒 —— 作業の口（10 秒で打ち切り）とは別の時計を渡すこと */
  fetchImpl: typeof fetch;
  receipt: () => { credential: string } | null;
}): FieldScaleClient {
  const api = new URL(deps.apiBaseUrl).origin;
  async function post<T>(route: 'wait' | 'take' | 'discard', body: unknown, signal?: AbortSignal): Promise<T> {
    const bound = deps.receipt();
    if (!bound) throw new FieldScaleError(0);
    const response = await deps.fetchImpl(`${api}/api/field-agent/scale/${route}`, {
      method: 'POST', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Field-Key': bound.credential },
      body: JSON.stringify(body),
      ...(signal ? { signal } : {}),
    });
    if (response.status !== 200) throw new FieldScaleError(response.status);
    return (await response.json()) as T;
  }
  return {
    first: (signal) => post<ScaleBoth>('wait', { after: null }, signal),
    wait: (after, signal) => post<ScaleBoth>('wait', { after }, signal),
    take: (source, seq, target) => post<ScaleTakeResult>('take', { source, seq, ...target }),
    discard: (source, seq) => post<ScaleDiscardResult>('discard', { source, seq }),
  };
}
