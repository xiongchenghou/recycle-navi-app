/**
 * 外場の「共有作業が変わった」待ち（{@code /field-agent/shared-work/wait}・長ポーリング・鍵は X-Field-Key）。
 *
 * 11-09 外場実時同期 ①（大王 11-08「内外同步要像大秤一样实时」）: これまで平板は 3 秒ごとに一覧を読みに行くだけで、
 * 内場が直してから映るまで最大 3 秒＋読みの時間かかっていた。後端は書いた取引が確定した瞬間に待ち手を起こすので、
 * 起きたらすぐ一覧を 1 回読む（作業ごとの読み直しは一覧の版が変わった作業だけ＝今までどおり）。
 * 答えの {@code changes} は自分の班次で変わった作業 id（後端が絞る）。平板は一覧を読むので id は使わず、
 * 「起きた」ことだけを使う（期限の空の答えでも 1 回読む＝借りの時刻切れを今までどおり拾う）。
 *
 * 口が無い後端（未配布・404）なら 3 秒ごとの巡回へ戻り、5 分後にまた試す。網の失敗は 1 巡回ぶん待ってから待ちへ戻る（熱いループにしない）。
 */
export class FieldChangesError extends Error {
  constructor(public readonly status: number) {
    super(`FIELD_CHANGES_${status}`);
  }
}

export interface FieldChangesReply {
  token: string;
  /** 前の番号から後に自分の班次で変わった作業（空＝変化なし・無い＝分からない） */
  changes?: string[];
}

export interface FieldChangesClient {
  wait(after: string | null, signal: AbortSignal): Promise<FieldChangesReply>;
}

export function createFieldChangesClient(deps: {
  apiBaseUrl: string;
  /** 待ちは後端で最大 25 秒 —— 作業の口（10 秒で打ち切り）とは別の時計を渡すこと */
  fetchImpl: typeof fetch;
  receipt: () => { credential: string } | null;
  /**
   * 前端の版（vite の __APP_VERSION__・柜台 iPad の app_version と同じ形）。待ちのたびに X-App-Version で名乗る ——
   * PC の「登録済み端末」に DT3 が何の版を回しているかが出る（2026-11-13 DT3 が配布 9 回を取り残し、外から見えなかった）
   */
  appVersion?: string;
}): FieldChangesClient {
  const api = new URL(deps.apiBaseUrl).origin;
  return {
    async wait(after, signal) {
      const bound = deps.receipt();
      if (!bound) throw new FieldChangesError(0);
      const response = await deps.fetchImpl(`${api}/api/field-agent/shared-work/wait`, {
        method: 'POST', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
        headers: {
          Accept: 'application/json', 'Content-Type': 'application/json', 'X-Field-Key': bound.credential,
          ...(deps.appVersion ? { 'X-App-Version': deps.appVersion } : {}),
        },
        body: JSON.stringify({ after }),
        signal,
      });
      if (response.status !== 200) throw new FieldChangesError(response.status);
      const body = (await response.json()) as { token?: unknown; changes?: unknown } | null;
      if (!body || typeof body.token !== 'string' || body.token === '') throw new FieldChangesError(-1);
      const changes = Array.isArray(body.changes) && body.changes.every((x) => typeof x === 'string') ? (body.changes as string[]) : undefined;
      return changes ? { token: body.token, changes } : { token: body.token };
    },
  };
}

/** 口が無い（404）とき、次に待ちを試すまで（その間は巡回の時計で読む） */
export const CHANGES_MISSING_RETRY_MS = 5 * 60_000;

/**
 * 待ちの輪。起きるたびに {@code poll} を 1 回（終わるまで次の待ちに行かない）。
 * 🔴 巡回（{@code fallback}）は呼ぶ側が<b>動かした状態で</b>渡す: 待ちが 1 度答えて使えると分かったら止め、
 * 使えない（404・網の失敗・未配対）と分かったらまた動かす。だから待ちが黙って死んでも巡回より遅くはならない。返す関数で止める。
 */
export function startFieldChangeLoop(opts: {
  client: FieldChangesClient;
  poll: () => Promise<void>;
  /** 画面が見えていて網があるか。無い間は待たずに retryMs ずつ様子を見る */
  readable: () => boolean;
  fallback: { start(): void; stop(): void };
  retryMs: number;
  missingRetryMs?: number;
  timers?: Pick<typeof globalThis, 'setTimeout' | 'clearTimeout'>;
}): () => void {
  const timers = opts.timers ?? globalThis;
  const abort = new AbortController();
  let stopped = false;
  let token: string | null = null;
  /** 起きたのに読めなかった（画面が隠れていた）＝見えるようになったら待つ前に 1 回読む */
  let missed = false;
  const sleep = (ms: number) => new Promise<void>((resolve) => {
    const t = timers.setTimeout(resolve, ms);
    abort.signal.addEventListener('abort', () => { timers.clearTimeout(t); resolve(); }, { once: true });
  });
  void (async () => {
    while (!stopped) {
      if (!opts.readable()) { await sleep(opts.retryMs); continue; }
      if (missed) { missed = false; await opts.poll().catch(() => undefined); continue; }
      try {
        const reply = await opts.client.wait(token, abort.signal);
        if (stopped) break;
        token = reply.token;
        opts.fallback.stop();
        // 隠れている間に起きた: 読みは飛ばされる（pollNow は隠れていると読まない）—— 番号だけ進めて黙らず、見えたら読む
        if (!opts.readable()) { missed = true; continue; }
        await opts.poll().catch(() => undefined);
      } catch (error) {
        if (stopped) break;
        const status = error instanceof FieldChangesError ? error.status : null;
        if (status === 404) {
          // 未配布の後端: 今までどおり巡回で読み、しばらくしてからまた試す
          opts.fallback.start();
          await sleep(opts.missingRetryMs ?? CHANGES_MISSING_RETRY_MS);
        } else {
          // 網の失敗・まだ配対していない: その間は巡回で読み、1 巡回ぶん待ってから待ちへ戻る（熱いループにしない）
          token = null;
          opts.fallback.start();
          await sleep(opts.retryMs);
        }
      }
    }
  })();
  return () => {
    stopped = true;
    abort.abort();
    opts.fallback.stop();
  };
}
