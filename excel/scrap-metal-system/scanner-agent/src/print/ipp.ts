import { URL } from 'node:url';
import type { Logger } from '../log';
import type { LanHttp } from '../net/lanHttp';
import {
  buildGetPrinterAttributes,
  buildPrintJob,
  decodeResponse,
  findValues,
  IPP_STATUS,
  isSuccess,
  readPrinterReadiness,
  statusName,
  type IppResponse,
  type IppVersion,
} from './ippCodec';
import { jpegToA4Pdf } from './pdfWrap';
import type { PrinterBackend, PrintOutcome, PrintRequest } from './PrinterBackend';

/**
 * AirPrint(IPP) で紙を1枚出す。**この経路は job を失敗させない** —
 * 失敗は必ず `{printed:false, printError}` として返る。
 *
 * 形式の選び方（`document-format-supported` に対して）:
 *   1. image/jpeg があればスキャン画像をそのまま送る（変換ゼロ）
 *   2. 無くて application/pdf があれば A4 一枚に包む
 *   3. どちらも無ければ Windows 印刷へ落とす（URF / PWG-raster の実装はしない。
 *      ラスタライザを書くのは別事業で、Windows のスプーラが既に持っている）
 */

export interface IppOptions {
  printerUrl: string;
  colorMode: string;
  requestTimeoutMs: number;
}

export interface IppDeps {
  options: IppOptions;
  http: LanHttp;
  logger: Logger;
  /** どの形式も合わないときの逃げ道。 */
  fallback?: PrinterBackend;
  /** テスト差し替え用。既定は pdf-lib 版。 */
  wrapPdf?: (jpeg: Buffer) => Promise<Buffer>;
  /** テスト差し替え用。既定は実時間で待つ。 */
  sleep?: (ms: number) => Promise<void>;
}

/** 0x0507 busy / 0x0505 一時エラーの再試行までの待ち。予算でさらに切り詰める。 */
export const IPP_BUSY_RETRY_DELAY_MS = 2000;

/** IPPS への昇格でも明示ポートを保持する。省略時は ipp/ipps とも 631（RFC 7472 §3）。 */
export function ippUrlToHttp(printerUrl: string, secure = false): string {
  const u = new URL(printerUrl);
  const isSecure = secure || u.protocol === 'ipps:';
  const scheme = isSecure ? 'https' : 'http';
  const port = u.port === '' ? '631' : u.port;
  return `${scheme}://${u.hostname}:${port}${u.pathname}${u.search}`;
}

export function createIppPrinter(deps: IppDeps): PrinterBackend {
  const { options: opt, http, logger } = deps;
  const wrapPdf = deps.wrapPdf ?? jpegToA4Pdf;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let requestId = 0;

  async function send(
    buf: Buffer,
    deadlineMs: number,
    secure: boolean
  ): Promise<{ http: number; ipp?: IppResponse }> {
    const res = await http({
      url: ippUrlToHttp(opt.printerUrl, secure),
      method: 'POST',
      headers: { 'Content-Type': 'application/ipp' },
      body: buf,
      timeoutMs: deadlineMs,
    });
    if (res.status !== 200) return { http: res.status };
    return { http: 200, ipp: decodeResponse(res.body) };
  }

  /** HTTP 426 は IPPS への昇格要求。1度だけ試す。 */
  async function sendWithUpgrade(
    build: (version: IppVersion) => Buffer,
    deadlineMs: number
  ): Promise<{ response: IppResponse; version: IppVersion; secure: boolean }> {
    let version: IppVersion = [2, 0];
    let secure = false;

    for (let round = 0; round < 3; round++) {
      const out = await send(build(version), deadlineMs, secure);
      if (out.http === 426 && !secure) {
        secure = true;
        continue;
      }
      if (out.http !== 200 || !out.ipp) {
        throw new Error(`ipp http ${out.http}`);
      }
      if (out.ipp.statusCode === IPP_STATUS.VERSION_NOT_SUPPORTED && version[0] === 2) {
        version = [1, 1];
        continue;
      }
      return { response: out.ipp, version, secure };
    }
    throw new Error('ipp negotiation did not settle');
  }

  return {
    name: 'ipp',

    async validateConfiguration() {
      try {
        const attrs = await sendWithUpgrade(
          (version) =>
            buildGetPrinterAttributes({ printerUri: opt.printerUrl, requestId: ++requestId, version }),
          opt.requestTimeoutMs
        );
        if (!isSuccess(attrs.response.statusCode)) {
          return {
            ok: false,
            code: 'IPP_CONFIGURATION_CHECK_FAILED',
            detail: statusName(attrs.response.statusCode),
          };
        }
        const modes = findValues(attrs.response, 'print-color-mode-supported')
          .map(String)
          .map((mode) => mode.toLowerCase());
        if (modes.length > 0) {
          const accepted =
            opt.colorMode === 'color'
              ? modes.some((mode) => mode === 'color' || mode === 'auto')
              : modes.some((mode) => mode === 'monochrome' || mode === 'auto');
          if (!accepted) {
            return { ok: false, code: 'PRINT_COLOR_UNSUPPORTED', detail: 'requested color mode unavailable' };
          }
        }
        return { ok: true };
      } catch (e) {
        return {
          ok: false,
          code: 'IPP_CONFIGURATION_CHECK_FAILED',
          detail: e instanceof Error ? e.name : 'unknown',
        };
      }
    },

    async print(req: PrintRequest): Promise<PrintOutcome> {
      try {
        const attrTimeout = Math.max(1000, req.deadline.clamp(opt.requestTimeoutMs));
        const attrs = await sendWithUpgrade(
          (version) =>
            buildGetPrinterAttributes({ printerUri: opt.printerUrl, requestId: ++requestId, version }),
          attrTimeout
        );

        if (!isSuccess(attrs.response.statusCode)) {
          return fail(`Get-Printer-Attributes ${statusName(attrs.response.statusCode)}`);
        }

        // ⚠️ 形式を選ぶ前に「いま出せるか」を聞く。ここで断れば、複合機が
        //    紙切れ・紙詰まり・停止中だと申告しているのに送って「出しました」と
        //    記録する経路が塞がる。fallback へは落とさない —— 紙が出ないのは
        //    IPP の都合ではなく機械の状態なので、Windows 経由でも出ない。
        const readiness = readPrinterReadiness(attrs.response);
        if (!readiness.ready) {
          logger.warn('ipp_printer_not_ready', { jobId: req.jobId, reason: readiness.reason });
          return fail(readiness.reason ?? 'printer not ready');
        }

        const supported = findValues(attrs.response, 'document-format-supported').map(String);
        const scalings = findValues(attrs.response, 'print-scaling-supported').map(String);
        const order = pickFormats(supported);

        if (order.length === 0) {
          if (deps.fallback) {
            logger.info('ipp_fallback_to_windows', { supported: supported.join(',') });
            return deps.fallback.print(req);
          }
          return fail(
            `printer accepts none of image/jpeg, application/pdf (offers: ${supported.join(', ')})`
          );
        }

        let lastError = 'unknown';
        for (const format of order) {
          const document = format === 'application/pdf' ? await wrapPdf(req.data) : req.data;
          const attempt = await printOnce(req, format, document, scalings, attrs.version, attrs.secure);
          if (attempt.outcome.printed) return attempt.outcome;
          lastError = attempt.outcome.printError ?? 'unknown';
          // ⚠️ 次の形式へ降りる判断は **数値の状態コード**で決める。
          //    printError は人が読む文字列で、文言を整えた瞬間に降格が黙って止まる。
          if (attempt.statusCode !== IPP_STATUS.DOCUMENT_FORMAT_NOT_SUPPORTED) return attempt.outcome;
        }
        return fail(lastError);
      } catch (e) {
        return fail(e instanceof Error ? e.message : String(e));
      }
    },
  };

  async function printOnce(
    req: PrintRequest,
    format: string,
    document: Buffer,
    scalings: string[],
    version: IppVersion,
    secure: boolean
  ): Promise<{ outcome: PrintOutcome; statusCode?: number }> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const timeout = Math.max(1000, req.deadline.clamp(opt.requestTimeoutMs));
      if (req.deadline.remaining() <= 0) return { outcome: fail('print budget exhausted') };

      const buf = buildPrintJob({
        printerUri: opt.printerUrl,
        requestId: ++requestId,
        jobName: `license-${req.jobId}-${req.side}`,
        documentFormat: format,
        data: document,
        version,
        printColorMode: opt.colorMode,
        ...(scalings.includes('fit') ? { printScaling: 'fit' } : {}),
      });

      const out = await send(buf, timeout, secure);
      if (out.http !== 200 || !out.ipp) return { outcome: fail(`Print-Job http ${out.http}`) };
      const code = out.ipp.statusCode;
      if (isSuccess(code)) return { outcome: { printed: true }, statusCode: code };

      // 一時的なもの（混雑・一時エラー）だけ1回だけ再試行する。
      const temporary =
        code === IPP_STATUS.SERVER_ERROR_BUSY || code === IPP_STATUS.SERVER_ERROR_TEMPORARY_ERROR;
      if (temporary && attempt === 0) {
        // ⚠️ 間を置かずに投げ直しても、まだ同じ仕事で塞がっている。
        //    予算で切り詰めた短い待ちを挟む（印刷は job を失敗させないので、
        //    予算を使い切ったらそのとき諦めるだけで済む）。
        const wait = req.deadline.clamp(IPP_BUSY_RETRY_DELAY_MS);
        logger.warn('ipp_temporary', { status: statusName(code), retryInMs: wait });
        if (wait > 0) await sleep(wait);
        continue;
      }
      return { outcome: fail(`Print-Job ${statusName(code)}`), statusCode: code };
    }
    return { outcome: fail('Print-Job exhausted retries') };
  }
}

/** 送れる形式を優先順で返す。無変換の JPEG が最優先。 */
export function pickFormats(supported: string[]): string[] {
  const out: string[] = [];
  if (supported.includes('image/jpeg')) out.push('image/jpeg');
  if (supported.includes('application/pdf')) out.push('application/pdf');
  // 何も申告しないプリンタは実在する。その場合は JPEG を試す価値がある。
  if (out.length === 0 && supported.length === 0) out.push('image/jpeg');
  return out;
}

function fail(printError: string): PrintOutcome {
  return { printed: false, printError };
}
