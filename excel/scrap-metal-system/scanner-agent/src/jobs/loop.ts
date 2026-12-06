import type { ApiClient } from '../api/client';
import { isScanJob, isSlipPrintJob, type PollRequest, type RemoteScannerConfiguration } from '../api/types';
import type { SlipPrintRunner } from './slipPrintRunner';
import type { AgentConfig } from '../config';
import type { Logger } from '../log';
import type { ScannerBackend } from '../scan/ScannerBackend';
import { backoffDelay } from '../util/backoff';
import { AGENT_VERSION } from '../version';
import type { AgentState } from './agentState';
import type { Runner } from './runner';

/**
 * 巡回ループ。**poll そのものが心跳**なので、job を走らせている間も止めない
 * （画面は 30 秒無音で「スキャナー オフライン」を出す。2分の job で毎回それが出たら実用にならない）。
 *
 * 健全性確認の間隔が経路で違うのは、費用が2桁違うから:
 *   - eSCL … `GET /eSCL/ScannerStatus` は安い → 20 秒
 *   - WIA  … PowerShell を起こすのは高い（Excel と CPU を食い合う）→ 15 秒 TCP + 120 秒 列挙
 *     （その内訳は `scan/wia.ts` の healthCheck が持つ）
 */

export const ESCL_HEALTH_INTERVAL_MS = 20_000;
export const WIA_HEALTH_INTERVAL_MS = 15_000;
/** poll が落ち続けているときに、その事実を再び記録するまでの間隔。 */
export const POLL_FAILURE_LOG_WINDOW_MS = 5 * 60_000;

/**
 * 直前の poll がこれ以上かかっていたら、**サーバーが長ポーリングで抱えていた**とみなし、
 * 間隔を空けずに繋ぎ直す（サーバーに待ち手が居ない時間を作らない）。
 *
 * 🔴 「空だったら即座に繋ぎ直す」と単純に書いてはいけない。**長ポーリングを知らない
 * 古いサーバー**は空の応答を即返すので、そのまま熱いループになって本番を叩き続ける。
 * かかった時間で判断すれば、相手が旧版でも回線が詰まっていても、
 * 巡回の速さは**応答そのものが律速**になる。
 */
export const LONG_POLL_MIN_MS = 5_000;
/** 同じ不適合設定で PowerShell や複合機能力取得を叩き続けないための再確認間隔。 */
export const CONFIG_APPLY_RETRY_MS = 30_000;

/**
 * 失敗時の巡回間隔（仕様書 §4.6）。**巡回間隔そのものを伸ばすのがここの仕事**で、
 * `api/client.ts` の中の再試行（1回の tick の中で最大3回）とは別の層。
 *
 * 🔴 これが無いと、鍵が違うだけで **1.5 秒ごとに 403 を本番へ投げ続ける**
 * （毎分 40 回、無限に）。しかもログは5分に1行へ間引いてあるので、
 * **静かに叩き続ける**という一番たちの悪い形になる。
 */
export const POLL_BACKOFF_RUNGS_MS: readonly number[] = Object.freeze([1500, 3000, 6000, 12000, 30000]);
/** 403（鍵違い / チャネル閉鎖）は再試行で直らない。人が `.env` を直すまで最長間隔で待つ。 */
export const FORBIDDEN_POLL_BACKOFF_MS = 30_000;
const POLL_BACKOFF_JITTER = 0.2;

export interface PollLoopDeps {
  config: AgentConfig;
  api: ApiClient;
  scanner: ScannerBackend;
  runner: Runner;
  slipRunner?: SlipPrintRunner;
  state: AgentState;
  logger: Logger;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  /** 巡回間隔の散らし用。試験では固定値を渡す。 */
  random?: () => number;
  /** V84。空いている時だけ候補ランタイムを検証し、成功した一式を返す。 */
  applyConfiguration?: (configuration: RemoteScannerConfiguration) => Promise<RuntimeUpdate>;
}

export interface RuntimeUpdate {
  scanner: ScannerBackend;
  runner: Runner;
}

export interface PollLoop {
  /** 1回だけ poll する（試験と main の両方から使う）。 */
  tick(): Promise<void>;
  /** 1回だけ健全性を見る。 */
  healthTick(): Promise<void>;
  /** 走っている job の完了を待つ。 */
  drain(): Promise<void>;
  intervalMs(): number;
  healthIntervalMs(): number;
  start(): Promise<void>;
  stop(): void;
  isStopping(): boolean;
}

export function createPollLoop(deps: PollLoopDeps): PollLoop {
  const { config, api, state, logger, now, sleep } = deps;
  let activeScanner = deps.scanner;
  let activeRunner = deps.runner;
  const random = deps.random ?? Math.random;
  let stopping = false;
  let inFlight: Promise<void> = Promise.resolve();
  let consecutivePollFailures = 0;
  /** 直前の poll に成功するまでかかった時間（失敗した回は 0）。 */
  let lastPollDurationMs = 0;
  let lastPollFailureLoggedAt = Number.NEGATIVE_INFINITY;
  /** 0 = 失敗していない（通常の巡回間隔で回る）。 */
  let pollBackoffMs = 0;
  let lastConfigurationAttemptVersion: number | undefined;
  let lastConfigurationAttemptAt = Number.NEGATIVE_INFINITY;

  /** 何回続けて失敗したかを段に写す。段を超えたら最長のまま。 */
  function rungFor(failures: number): number {
    const i = Math.min(Math.max(failures, 1) - 1, POLL_BACKOFF_RUNGS_MS.length - 1);
    const rung = POLL_BACKOFF_RUNGS_MS[i] ?? FORBIDDEN_POLL_BACKOFF_MS;
    // base と cap に同じ値を渡すと backoffDelay は「その値を散らすだけ」になる。
    return backoffDelay(0, { baseMs: rung, capMs: rung, jitterRatio: POLL_BACKOFF_JITTER, random });
  }

  function payload(): PollRequest {
    const model = state.scannerModel();
    const appliedConfigVersion = state.appliedConfigVersion();
    const configError = state.configError();
    return {
      agentId: config.agentId,
      agentVersion: AGENT_VERSION,
      ...(deps.slipRunner === undefined ? {} : { slipPrintSupported: true }),
      scannerStatus: state.scannerStatus(now()),
      ...(model === undefined ? {} : { scannerModel: model }),
      ...(deps.applyConfiguration === undefined
        ? {}
        : {
            remoteConfigSupported: true,
            ...(appliedConfigVersion === undefined ? {} : { appliedConfigVersion }),
            ...(configError === undefined ? {} : { configError }),
          }),
    };
  }

  async function applyRemoteConfiguration(configuration: RemoteScannerConfiguration): Promise<boolean> {
    if (!deps.applyConfiguration || state.appliedConfigVersion() === configuration.version) return false;
    if (state.isBusy()) return true;

    const t = now();
    if (
      lastConfigurationAttemptVersion === configuration.version &&
      t - lastConfigurationAttemptAt < CONFIG_APPLY_RETRY_MS
    ) {
      return true;
    }
    lastConfigurationAttemptVersion = configuration.version;
    lastConfigurationAttemptAt = t;

    try {
      const next = await deps.applyConfiguration(configuration);
      activeScanner = next.scanner;
      activeRunner = next.runner;
      state.noteConfigApplied(configuration.version);
      logger.info('remote_configuration_applied', {
        version: configuration.version,
        scanDpi: configuration.scanDpi,
        printColorMode: configuration.printColorMode,
      });
    } catch (e) {
      const detail = e instanceof Error ? e.message : 'unknown';
      state.noteConfigError(`CONFIG_APPLY_FAILED:${detail}`);
      logger.warn('remote_configuration_rejected', {
        version: configuration.version,
        detail: e instanceof Error ? e.name : 'unknown',
      });
    }
    // 適用結果は次の poll で報告する。古い状態のまま同じ応答の job は走らせない。
    return true;
  }

  const loop: PollLoop = {
    // ⚠️ 失敗中のバックオフは busy よりも優先する。サーバーに声が届いていないのだから、
    //    心跳を速く打っても誰も聞いていない。届くようになれば1回の成功で元へ戻る。
    intervalMs: () =>
      pollBackoffMs > 0
        ? pollBackoffMs
        : // サーバーが抱えていた ＝ 向こうで待てるので、こちらで待たない
          lastPollDurationMs >= LONG_POLL_MIN_MS
          ? 0
          : state.isBusy()
            ? config.pollIntervalBusyMs
            : config.pollIntervalMs,
    healthIntervalMs: () =>
      activeScanner.name === 'wia' ? WIA_HEALTH_INTERVAL_MS : ESCL_HEALTH_INTERVAL_MS,
    isStopping: () => stopping,

    async healthTick() {
      try {
        // ⚠️ job の最中は**高い確認を省く**。WIA の機器列挙は PowerShell を起こすので、
        //    Transfer() が走っている最中に重ねると CPU を食い合ううえ、
        //    同じ機器へ 2 つの WIA セッションを開きに行くことになる。
        const health = await activeScanner.healthCheck({ skipExpensive: state.isBusy() });
        state.noteHealth(health, now());
        if (!health.ok) {
          logger.warn('scanner_unhealthy', { backend: activeScanner.name, detail: health.detail });
        }
      } catch (e) {
        state.noteHealth({ ok: false, detail: 'health check threw' }, now());
        logger.warn('health_check_threw', { detail: e instanceof Error ? e.name : 'unknown' });
      }
    },

    async tick() {
      const startedAt = now();
      const res = await api.poll(payload());
      // 失敗した回は 0 に戻す（タイムアウトの 35 秒を「サーバーが抱えていた」と
      // 読むと、繋がっていないのに全速で叩き続けることになる。失敗中は下のバックオフが正）。
      lastPollDurationMs = res.ok ? now() - startedAt : 0;
      if (!res.ok) {
        // 🔴 黙って失敗し続けない。無人 PC ではログが唯一の手掛かりで、
        //    「毎行出す」（1分で40行）と「一行も出さない」（運用日誌が全部緑に見える）は
        //    どちらも同じくらい役に立たない。最初の1回と、その後は5分ごとに1回。
        consecutivePollFailures++;

        // 次に叩くまでの間隔を決める。ここを飛ばすと 403 が無限のホットループになる。
        if (res.status === 403) {
          // 鍵違い / チャネル閉鎖。再送しても直らないので最長で待つ（散らさない）。
          pollBackoffMs = FORBIDDEN_POLL_BACKOFF_MS;
        } else if (res.retryAfterMs !== undefined) {
          // 429 など。サーバーの言い値を守る。
          // 上限は client.ts が MAX_RETRY_AFTER_MS で切って記録済みなので、ここは素直に使う。
          pollBackoffMs = res.retryAfterMs;
        } else {
          pollBackoffMs = rungFor(consecutivePollFailures);
        }

        const t = now();
        if (consecutivePollFailures === 1 || t - lastPollFailureLoggedAt >= POLL_FAILURE_LOG_WINDOW_MS) {
          lastPollFailureLoggedAt = t;
          logger.warn('poll_failing', {
            status: res.status,
            kind: res.kind,
            consecutive: consecutivePollFailures,
            nextPollInMs: pollBackoffMs,
            // 何が起きたか（サーバーの返答の先頭・通信例外の文言）。無いと「失敗している」ことしか分からない。
            // 共有鍵はロガーが伏せる。
            ...(res.body ? { reason: res.body } : {}),
          });
        }
        return;
      }
      if (consecutivePollFailures > 0) {
        logger.info('poll_recovered', { afterFailures: consecutivePollFailures });
        consecutivePollFailures = 0;
        lastPollFailureLoggedAt = Number.NEGATIVE_INFINITY;
      }
      pollBackoffMs = 0;
      if (
        res.data.configuration !== undefined &&
        (await applyRemoteConfiguration(res.data.configuration))
      ) {
        return;
      }
      const job = res.data.job;
      if (job === null || job === undefined) return;
      if (isSlipPrintJob(job)) {
        if (!deps.slipRunner) { logger.warn('slip_print_unsupported', { jobId: job.id }); return; }
        inFlight = deps.slipRunner.run(job).catch(() => logger.error('slip_runner_threw', { jobId: job.id }));
        return;
      }
      if (!isScanJob(job)) {
        logger.warn('poll_returned_malformed_job', { keys: Object.keys(job as object).join(',') });
        return;
      }
      // ⚠️ await しない。job の最中も poll を続けるのが心跳の要件。
      //    2件目が来たら runner 自身が agent_busy で即失敗させる。
      inFlight = activeRunner.run(job).catch((e: unknown) => {
        logger.error('runner_threw', { jobId: job.id, detail: e instanceof Error ? e.name : 'unknown' });
      });
    },

    async drain() {
      await inFlight;
    },

    stop() {
      stopping = true;
    },

    async start() {
      let lastHealthAt = Number.NEGATIVE_INFINITY;
      let healthInFlight: Promise<void> | undefined;

      while (!stopping) {
        // 🔴 健全性確認は **await しない**。WIA の機器列挙は最大 20 秒かかりうるので、
        //    直列にすると 20s(列挙) + 10s(poll) + 5s(間隔) で
        //    サーバー側の 30 秒オフライン判定を job の最中に踏み抜く。
        //    心跳が健全性確認を待つ理由は無い — 状態は前回の結果で申告すればよい。
        if (!healthInFlight && now() - lastHealthAt >= loop.healthIntervalMs()) {
          lastHealthAt = now();
          healthInFlight = loop.healthTick().finally(() => {
            healthInFlight = undefined;
          });
        }
        await loop.tick();
        await sleep(loop.intervalMs());
      }
      if (healthInFlight) await healthInFlight;
      await loop.drain();
    },
  };

  return loop;
}
