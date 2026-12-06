import type { ApiClient } from '../api/client';
import { scanJobMode, scanJobUploadsImage, scanStillWanted, type ScanJob } from '../api/types';
import type { AgentConfig } from '../config';
import { cropCardFromJpeg, detectCardPresence } from '../image/cardCrop';
import { parseJpegInfo, type JpegInfo } from '../image/jpegInfo';
import type { Logger } from '../log';
import { passthroughCopyComposer, type CopyComposer } from '../print/copyComposer';
import type { PrinterBackend, PrintOutcome } from '../print/PrinterBackend';
import { regionToPixels } from '../scan/region';
import type { ScannerBackend, ScanResult } from '../scan/ScannerBackend';
import { API_BACKOFF, backoffDelay, SCAN_BACKOFF } from '../util/backoff';
import type { TempFiles } from '../util/tempFiles';
import type { AgentState } from './agentState';
import { createDeadline, type Deadline } from './deadline';
import {
  agentError,
  AgentError,
  classifyLanError,
  isAgentError,
  RETRYABLE,
  type AgentErrorCode,
} from './errors';

/**
 * job の状態機。ハードウェアは両方とも注入された interface なので、
 * この層は実機なしで全部試験できる。
 *
 * 順番（跨層裁定 3。規劃書 §4.2 の図とは意図的に違う）:
 *   claim → progress → scan → VALIDATE → 「result」でアップロード → print → 「print-result」 → 後片付け
 *
 * アップロードを先にする理由:
 *   - 保管が本体。紙は副産物
 *   - OCR がその分早く始まる
 *   - プリンタが固まってもアップロードを巻き込まない
 *
 * 3つの不変条件:
 *   1. 印刷は **job を失敗させない**（例外も戻り値も `{printed:false, printError}` になる）
 *   2. `printCopy:false` は失敗ではない → `{printed:false}`、**`printError` キーは付けない**
 *   3. 成功したスキャンは**捨てない** — アップロードだけは job の予算を越えてでも粘る
 */

export interface Runner {
  run(job: ScanJob): Promise<void>;
}

export interface RunnerDeps {
  config: AgentConfig;
  api: ApiClient;
  scanner: ScannerBackend;
  printer: PrinterBackend;
  copyComposer?: CopyComposer;
  temp: TempFiles;
  logger: Logger;
  state: AgentState;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}

/** 返ってきた画像の寸法がこの割合を外れたら「領域が守られていない」。 */
export const DIMENSION_TOLERANCE = 0.2;
const UPLOAD_ATTEMPTS = 6;

export function createRunner(deps: RunnerDeps): Runner {
  const { config, api, scanner, printer, temp, logger, state, now, sleep } = deps;
  const copyComposer = deps.copyComposer ?? passthroughCopyComposer;

  return {
    async run(job: ScanJob): Promise<void> {
      // 1台の代理は同時に1件だけ。2件目は 200ms で失敗させる —
      // 3分待たせて黙って期限切れになるより、現場にはよほど親切。
      if (state.isBusy()) {
        const err = agentError('agent_busy', 'another job is in flight');
        logger.warn('job_rejected_busy', { jobId: job.id });
        await api.fail(job.id, { error: err.toFailBody() });
        return;
      }
      state.setBusy(true);

      // printCopy が無いなら印刷の取り分をスキャンへ返す。
      const budgetMs = config.scanBudgetMs + (job.printCopy ? 0 : config.printBudgetMs);
      const deadline = createDeadline(budgetMs, now);
      const startedAt = now();
      const tempName = `scan-${job.id}.jpg`;

      logger.info('job_claimed', {
        jobId: job.id,
        customerId: job.customerId,
        side: job.side,
        printCopy: job.printCopy,
        backend: scanner.name,
      });

      try {
        // 進捗は「読み取り中」を画面に出すためだけのもの。失敗しても先へ進む。
        const progress = await api.progress(job.id, { status: 'SCANNING' });
        if (!progress.ok) logger.debug('progress_not_delivered', { jobId: job.id, status: progress.status });

        const scanned = await scanAndValidate(job, deadline, startedAt);
        // 受付日時ではなく、実際に原稿を読み取れた時刻。紙だけ見ても撮影時点が分かる。
        const capturedAtMs = now();
        const imagePath = await temp.write(tempName, scanned.result.data);

        // ── アップロード（保管が最優先） ──────────────────────────────
        // ⚠️ COPY_ONLY だけは送らない。「紙だけ出して画像は残さない」を選んだ人にとって、
        //    画像が事務所の PC から一歩でも外へ出た時点で約束が破れている。だから
        //    後端の 409 に頼らず、ここで**そもそも送らない**（後端側の拒否は二重の守り）。
        //    このとき job を終わらせるのは下の printResult —— 紙が唯一の成果物だから。
        if (scanJobUploadsImage(job)) {
          const uploaded = await upload(job, scanned.result);
          if (uploaded === 'cancelled') {
            logger.warn('job_cancelled_before_upload', { jobId: job.id });
            return;
          }
          if (uploaded === 'failed') {
            await api.fail(job.id, {
              error: agentError('protocol_error', 'upload rejected by server').toFailBody(),
            });
            return;
          }
        }

        // ── 紙のコピー（ここから先は job を失敗させない） ───────────────
        const outcome = job.printCopy
          ? await printSafely(job, scanned.result, imagePath, capturedAtMs)
          : // ⚠️ printError キーを付けないこと。前端は printError の有無で
            //    「失敗した」と「頼まれていない」を見分ける。
            ({ printed: false } satisfies PrintOutcome);

        const reported = await api.printResult(job.id, outcome);
        if (!reported.ok) {
          logger.warn('print_result_not_delivered', { jobId: job.id, status: reported.status });
        }

        logger.info('job_done', {
          jobId: job.id,
          mode: scanJobMode(job),
          durationMs: now() - startedAt,
          printed: outcome.printed,
          outcome: 'ok',
        });
      } catch (e) {
        const err = toAgentError(e);
        logger.error('job_failed', {
          jobId: job.id,
          code: err.code,
          detail: err.detail,
          durationMs: now() - startedAt,
          outcome: 'failed',
        });
        const sent = await api.fail(job.id, { error: err.toFailBody() });
        if (!sent.ok) logger.warn('fail_not_delivered', { jobId: job.id, status: sent.status });
      } finally {
        // 成功・失敗・想定外の例外、どの経路でも消す。
        await temp.removeAll().catch(() => {});
        state.setBusy(false);
      }
    },
  };

  // ── スキャンと検証 ───────────────────────────────────────────────────────

  async function scanAndValidate(
    job: ScanJob,
    deadline: Deadline,
    startedAt: number
  ): Promise<{ result: ScanResult; dpi: number }> {
    let dpi = config.scanDpi;
    for (let round = 0; round < 2; round++) {
      const scanned = await scanWithRetry(job, deadline, dpi, startedAt);
      const info = parseJpegInfo(scanned.data); // JPEG でなければここで invalid_image
      // 領域が守られていれば素通し、守られていなければ切り出して救う。
      // ⚠️ 上限バイト数は**切り出した後**の姿で測る — 保管するのも紙にするのもそちらなので、
      //    全面の大きさを理由に dpi を落として撮り直すのは無意味な往復になる。
      const kept = honorOrCrop(job, scanned, info, dpi);
      const result = kept.result;

      if (result.data.length <= config.scanMaxBytes) {
        logger.info('scan_ok', {
          jobId: job.id,
          dpi,
          width: kept.width,
          height: kept.height,
          cropped: kept.cropped,
          bytes: result.data.length,
        });
        return { result, dpi };
      }
      if (round === 1 || dpi === config.scanFallbackDpi) {
        throw agentError(
          'image_too_large',
          `${result.data.length} bytes at ${dpi}dpi exceeds ${config.scanMaxBytes}`
        );
      }
      logger.warn('scan_too_large_retrying', {
        jobId: job.id,
        bytes: result.data.length,
        nextDpi: config.scanFallbackDpi,
      });
      dpi = config.scanFallbackDpi;
    }
    throw agentError('image_too_large', 'fallback dpi still too large');
  }

  /**
   * 🔴 **原稿台に何も載っていないまま「写し済み」が確定するのを止める唯一の門。**
   *
   * 押してから約 3 秒で代理が無人で読むので、人が置き忘れた台がそのまま読まれ得る。
   * 白紙が保管され、顧客は `✓` になり、OCR の空振りは「登録は終わっています」に見える。
   * **保管を拒むほうが、白紙を法定記録として残すよりずっと軽い。**
   *
   * `detectCardPresence` が答えるのは「何か在るか」だけ（形の妥当性は見ない）。
   * 理由はあちらの doc comment に書いた。
   *
   * ⚠️ **decode できないときは通す。** 判定できないことを「無い」と言うと、
   * 読める画像を持っているのに保管を捨てることになる。上限を超える大きさや壊れた
   * JPEG は `parseJpegInfo` と `scanMaxBytes` が別に見ているので、ここで兼ねない。
   */
  function assertSomethingOnTheGlass(job: ScanJob, result: ScanResult, info: JpegInfo): void {
    const presence = detectCardPresence(result.data);
    if (presence.present) {
      logger.debug('card_present', {
        jobId: job.id,
        boxW: presence.box.w,
        boxH: presence.box.h,
        areaRatio: Number(presence.areaRatio.toFixed(4)),
      });
      return;
    }
    if (presence.reason === 'decode_failed') {
      logger.warn('card_presence_undecidable', { jobId: job.id, detail: presence.detail });
      return;
    }
    logger.warn('card_not_on_platen', {
      jobId: job.id,
      detail: presence.detail,
      width: info.width,
      height: info.height,
    });
    throw agentError('card_not_found', presence.detail);
  }

  /**
   * 🔴 **やり直す前に「この依頼はまだ生きていて、まだ新しいか」を必ず問う。**
   *
   * <p>複合機が塞がっていると走査は 2/4/8 秒おきに繰り返され、押してから最大 110 秒
   * 後ろへずれる。その間に証件は返却され、次の客の証件が台へ載る —— 遅れて成功した
   * 走査は<b>別人の免許証をこの顧客の写しとして</b>保管する。人が「中止」を押しても
   * 代理には届かない（取消は行を書き替えるだけ）ので、同じことが起きる。</p>
   *
   * <p><b>1 回目は問わない。</b> poll で受け取った直後なので構造的に新しく、
   * 台の中身も押した人が置いたものと考えてよい。危ないのは<b>やり直しの側</b>だけ。</p>
   *
   * <p>🔴 <b>確認が取れないときは走査しない。</b> 判断の向きが他の分岐と逆なのは意図的:
   * 読んだ結果の誤りは「別人の法定記録」という<b>誰も気づけない</b>事故になり、
   * 読まなかった結果は「失敗しました」という<b>人が気づける</b>失敗で押し直せば済む。</p>
   */
  async function assertScanStillWanted(job: ScanJob, attempt: number): Promise<void> {
    const res = await api.progress(job.id, { status: 'SCANNING' });
    const verdict = scanStillWanted(res.ok ? res.data : null, config.scanFreshnessMs);
    if (verdict.ok) return;
    logger.warn('scan_abandoned', {
      jobId: job.id,
      attempt,
      reason: verdict.reason,
      detail: verdict.detail,
    });
    if (verdict.reason === 'stale') throw agentError('scan_too_late', verdict.detail);
    throw agentError('job_no_longer_current', `${verdict.reason}: ${verdict.detail}`);
  }

  async function scanWithRetry(
    job: ScanJob,
    deadline: Deadline,
    dpi: number,
    startedAt: number
  ): Promise<ScanResult> {
    let attempt = 0;
    let last: AgentError = agentError('scan_timeout', 'no attempt was made');
    for (;;) {
      if (deadline.expired()) throw agentError('scan_timeout', `budget ${deadline.totalMs}ms exhausted`);
      // 1 回目は poll 直後で構造的に新しい。2 回目以降だけ問う
      if (attempt > 0) await assertScanStillWanted(job, attempt);

      // 🔴 **1 回の走査の内部にも待ちがある。** eSCL は ScanJobs の 503 を 10 回、
      //    NextDocument の 503 を 30 回、1 秒おきに待つ（合計 ~40 秒）。予算(110 秒)を
      //    そのまま渡すと、その待ちの間だけ鮮度の門を通らない —— 1 回目の走査が
      //    内部で 40 秒待ってから撮ると、**一度も検査されないまま**遅れた撮影になる。
      //    だから機器へ渡すのは**鮮度の残り**を上限にした子予算にする。
      //    escl.ts の両方の待ちループが `deadline.remaining()` を見ているので、これで切れる。
      const freshLeftMs = config.scanFreshnessMs - (now() - startedAt);
      if (freshLeftMs <= 0) {
        logger.warn('scan_abandoned', {
          jobId: job.id,
          attempt,
          reason: 'stale',
          detail: `no freshness left (limit ${config.scanFreshnessMs}ms)`,
        });
        throw agentError('scan_too_late', `freshness budget ${config.scanFreshnessMs}ms exhausted`);
      }

      try {
        return await scanner.scan({
          jobId: job.id,
          dpi,
          outPath: temp.path(`scan-${job.id}.jpg`),
          deadline: deadline.grant(freshLeftMs),
        });
      } catch (e) {
        last = toAgentError(e);
        if (!last.retryable) throw last;
        const wait = backoffDelay(attempt, SCAN_BACKOFF);
        attempt++;
        if (deadline.remaining() <= wait) {
          throw agentError('scan_timeout', `${last.code} and budget exhausted after ${attempt} tries`);
        }
        logger.warn('scan_retry', { jobId: job.id, attempt, code: last.code, waitMs: wait });
        await sleep(wait);
      }
    }
  }

  /**
   * 「機器が ScanRegion を黙って無視した」を掴む唯一の仕掛け。
   * 無いと、この不具合は「OCR の精度が悪い」という形で本番に届く。
   *
   * 掴んだあとの身の振り方が 2 通りある:
   *   - 守られていた → そのまま素通し（画像に一切触らない）
   *   - 無視された   → **全面から札を切り出して救う**。Brother MFC-J5630CDW は
   *     何を頼んでも 1680x2193 を返すので、落としていたらこの機種では機能しない
   *   - 切り出しも信用できない → **落とす**。全面を黙って保管するほうが害が大きい
   *     （札が小さすぎて OCR が読めない・あるいは半分切れた画像に誰も気づかない）
   */
  function honorOrCrop(
    job: ScanJob,
    result: ScanResult,
    info: JpegInfo,
    dpi: number
  ): { result: ScanResult; width: number; height: number; cropped: boolean } {
    const expected = regionToPixels(config.scanRegionMm, dpi);
    const offBy = (actual: number, want: number) => Math.abs(actual - want) / want;
    if (
      offBy(info.width, expected.width) <= DIMENSION_TOLERANCE &&
      offBy(info.height, expected.height) <= DIMENSION_TOLERANCE
    ) {
      // 🔴 素通しする前に「台の上に何か在るか」を必ず見る。
      //    ここを飛ばしていたのが白紙事故の本体 —— 領域を守る機種（事務所の EPSON）は
      //    空の台でも「正しい寸法の白紙」を返すので、下の切り出し経路に一度も入らない。
      assertSomethingOnTheGlass(job, result, info);
      return { result, width: info.width, height: info.height, cropped: false };
    }

    const got = `got ${info.width}x${info.height}, expected ~${expected.width}x${expected.height} at ${dpi}dpi`;
    if (!config.scanAutoCrop) {
      throw agentError('region_not_honored', `${got}; auto-crop disabled (SCAN_AUTO_CROP=false)`);
    }

    const outcome = cropCardFromJpeg(result.data, {
      ...(result.platenWidthMm === undefined ? {} : { platenWidthMm: result.platenWidthMm }),
    });
    if (!outcome.ok) {
      logger.warn('card_crop_rejected', {
        jobId: job.id,
        reason: outcome.reason,
        detail: outcome.detail,
        width: info.width,
        height: info.height,
      });
      // ⚠️ 「台に何も無い」を `region_not_honored` に混ぜない。前者は人が札を置けば直り、
      //    後者は機器の癖で人には直せない。同じ名前で報せると現場が打つ手を誤る。
      if (outcome.reason === 'card_not_found' || outcome.reason === 'box_too_small') {
        throw agentError('card_not_found', `${outcome.reason}; ${outcome.detail}`);
      }
      throw agentError('region_not_honored', `${got}; auto-crop rejected (${outcome.reason})`);
    }
    logger.info('card_cropped', {
      jobId: job.id,
      fromWidth: info.width,
      fromHeight: info.height,
      toWidth: outcome.width,
      toHeight: outcome.height,
      rotation: outcome.rotation,
      pxPerMm: Math.round(outcome.pxPerMm * 100) / 100,
      platenWidthMm: result.platenWidthMm ?? null,
      bytesBefore: result.data.length,
      bytesAfter: outcome.data.length,
    });
    return {
      result: { ...result, data: outcome.data, mime: 'image/jpeg' },
      width: outcome.width,
      height: outcome.height,
      cropped: true,
    };
  }

  // ── アップロード ─────────────────────────────────────────────────────────

  async function upload(job: ScanJob, result: ScanResult): Promise<'ok' | 'cancelled' | 'failed'> {
    const body = { mime: result.mime, imageBase64: result.data.toString('base64') };
    for (let attempt = 0; attempt < UPLOAD_ATTEMPTS; attempt++) {
      const res = await api.result(job.id, body);
      if (res.ok) {
        if (res.data.late) logger.warn('upload_after_expiry', { jobId: job.id });
        return 'ok';
      }
      // 410 = job は取消済み。もう受け取り手が居ないので粘らない。
      if (res.status === 410) return 'cancelled';
      if (!res.retryable) {
        logger.error('upload_rejected', { jobId: job.id, status: res.status });
        return 'failed';
      }
      if (attempt === UPLOAD_ATTEMPTS - 1) break;
      // ⚠️ ここは job の deadline で切らない。スキャンは成功しているので、
      //    時計が切れたからといって免許証の画像を捨てるほうが害が大きい。
      const wait = backoffDelay(attempt, API_BACKOFF);
      logger.warn('upload_retry', { jobId: job.id, attempt: attempt + 1, status: res.status, waitMs: wait });
      await sleep(wait);
    }
    logger.error('upload_gave_up', { jobId: job.id, attempts: UPLOAD_ATTEMPTS });
    return 'failed';
  }

  // ── 印刷（絶対に job を落とさない） ──────────────────────────────────────

  async function printSafely(
    job: ScanJob,
    result: ScanResult,
    imagePath: string,
    capturedAtMs: number
  ): Promise<PrintOutcome> {
    // 印刷は job の予算とは**別枠**。ここで固まってもアップロードは既に済んでいる。
    const printDeadline = createDeadline(config.printBudgetMs, now);
    try {
      // 顧客名・伝票番号は渡さない。紙の控えは画像＋取込日時＋車号だけ。
      const copy = await copyComposer.compose({
        imagePath,
        outputPath: temp.path(`copy-${job.id}.jpg`),
        data: result.data,
        mime: result.mime,
        capturedAtMs,
        ...(job.plateNo === undefined ? {} : { plateNo: job.plateNo }),
        deadline: printDeadline,
      });
      const outcome = await printer.print({
        jobId: job.id,
        side: job.side,
        data: copy.data,
        mime: copy.mime,
        imagePath: copy.imagePath,
        deadline: printDeadline,
      });
      if (!outcome.printed) logger.warn('print_failed', { jobId: job.id, printError: outcome.printError });
      return outcome;
    } catch (e) {
      // backend が例外を投げても job は成功のまま。ここが最後の砦。
      const message = e instanceof Error ? e.name : 'unknown';
      logger.error('print_preparation_or_backend_threw', { jobId: job.id, detail: message });
      return { printed: false, printError: `copy preparation or ${printer.name} print failed (${message})` };
    }
  }
}

/**
 * 何が飛んできても AgentError に均す。ループを止めないための最終防壁。
 * ⚠️ 例外の message は載せない — Windows のエラー文にはパスや利用者名が混ざる。
 */
export function toAgentError(e: unknown): AgentError {
  if (isAgentError(e)) return e;
  const raw = typeof e === 'object' && e !== null && 'code' in e ? (e as { code: unknown }).code : undefined;
  if (typeof raw === 'string') {
    if (raw in RETRYABLE) return new AgentError(raw as AgentErrorCode, '');
    return classifyLanError(e, 'runner');
  }
  return agentError('protocol_error', e instanceof Error ? e.name : 'unknown');
}
