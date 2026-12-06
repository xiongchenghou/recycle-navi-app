import { existsSync, promises as fsp } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createApiClient } from './api/client';
import type { RemoteScannerConfiguration } from './api/types';
import { applyRemoteConfiguration, ConfigError, loadConfig, type AgentConfig } from './config';
import { createAgentState } from './jobs/agentState';
import { createPollLoop, type PollLoop } from './jobs/loop';
import { createRunner } from './jobs/runner';
import { createSlipPrintRunner } from './jobs/slipPrintRunner';
import { createSlipIppPrinter, type SlipPrinter } from './print/slipIpp';
import { createSlipWindowsPrinter } from './print/slipWindows';
import { consoleMirrorWanted, createLogger, guardStdio, type Logger } from './log';
import { lanHttp } from './net/lanHttp';
import { createPowerShellCopyComposer, passthroughCopyComposer } from './print/copyComposer';
import { createIppPrinter } from './print/ipp';
import { disabledPrinter, type PrinterBackend } from './print/PrinterBackend';
import { createWindowsPrinter } from './print/windowsPrint';
import { createEsclBackend } from './scan/escl';
import type { ScannerBackend } from './scan/ScannerBackend';
import { createWiaBackend } from './scan/wia';
import { createPowerShellRunner } from './util/powershell';
import { createTempFiles } from './util/tempFiles';
import { acquireSingleInstance } from './util/singleInstance';
import { AGENT_VERSION } from './version';

/**
 * 常駐プロセスの入口。
 *   1. `.env` を読んで検証（足りない鍵は**日本語で名指し**して終了コード 1）
 *   2. 選んだ経路が必要とする `.ps1` の実在を起動時に確かめる
 *      （壊れた配置は最初の1件目のお客さんではなく、起動の瞬間に落ちるべき）
 *   3. 前回の異常終了が残した一時ファイルを掃除
 *   4. 巡回ループ開始。ループは**死なない** — 想定外は記録して続けるか、
 *      本当に回復不能なら exit(1) して NSSM / タスクスケジューラに再起動させる
 */

const STALE_TEMP_MS = 6 * 3600 * 1000;

function scriptsDir(): string {
  // dist/main.js から見て `../scripts`。ソース（src/main.ts）から tsx で動かすときも同じ。
  return path.resolve(__dirname, '..', 'scripts');
}

export function buildScanner(config: AgentConfig, logger: Logger): ScannerBackend {
  if (config.scanBackend === 'escl') {
    if (!config.scannerUrl) throw new ConfigError('SCANNER_URL が設定されていません。');
    return createEsclBackend({
      options: {
        baseUrl: config.scannerUrl,
        region: config.regionUnits,
        dpi: config.scanDpi,
        mustHonor: config.esclMustHonor,
        requestTimeoutMs: 30_000,
        ...(config.scanIntent === undefined ? {} : { intent: config.scanIntent }),
      },
      http: lanHttp,
      logger,
      sleep,
    });
  }
  return createWiaBackend({
    options: {
      scriptPath: path.join(scriptsDir(), 'wia-scan.ps1'),
      deviceName: config.wiaDeviceName,
      ...(config.wiaDeviceId === undefined ? {} : { deviceId: config.wiaDeviceId }),
      region: config.regionPixels,
      dpi: config.scanDpi,
      requestTimeoutMs: 90_000,
      ...(hostOf(config.scannerUrl) === undefined ? {} : { host: hostOf(config.scannerUrl) as string }),
    },
    run: createPowerShellRunner(),
    readFile: (p) => fsp.readFile(p),
    logger,
  });
}

export function buildPrinter(config: AgentConfig, logger: Logger): PrinterBackend {
  const windows = createWindowsPrinter({
    options: {
      scriptPath: path.join(scriptsDir(), 'print-image.ps1'),
      ...(config.windowsPrinterName === undefined ? {} : { printerName: config.windowsPrinterName }),
      // ⚠️ IPP が全形式を拒んで windows へ落ちる経路（下の fallback）でも同じ色になるよう、
      //    config の値をそのまま渡す — 経路ごとに別の色を持たせない。
      colorMode: config.printColorMode,
      requestTimeoutMs: config.printBudgetMs,
    },
    run: createPowerShellRunner(),
    logger,
  });

  switch (config.printBackend) {
    case 'none':
      return disabledPrinter;
    case 'windows':
      return windows;
    case 'ipp':
      if (!config.printerIppUrl) throw new ConfigError('PRINTER_IPP_URL が設定されていません。');
      return createIppPrinter({
        options: {
          printerUrl: config.printerIppUrl,
          colorMode: config.printColorMode,
          requestTimeoutMs: config.printBudgetMs,
        },
        http: lanHttp,
        logger,
        // どの形式も受けないプリンタのときだけ Windows のスプーラへ落ちる。
        fallback: windows,
      });
  }
}

/** 選んだ経路に必要な `.ps1` が本当に置かれているかを起動時に確かめる。 */
export function requiredScripts(config: AgentConfig): string[] {
  const out: string[] = [];
  if (config.scanBackend === 'wia') out.push(path.join(scriptsDir(), 'wia-scan.ps1'));
  if (config.printBackend === 'windows' || config.printBackend === 'ipp') {
    out.push(path.join(scriptsDir(), 'compose-copy-image.ps1'));
    out.push(path.join(scriptsDir(), 'print-image.ps1'));
  }
  if (config.slipPrinterName !== undefined) out.push(path.join(scriptsDir(), 'print-slip.ps1'));
  return out;
}

/** 伝票の刷り先。プリンタ名があれば公式ドライバ、無ければ IPP、どちらも無ければ伝票印刷はしない。 */
export function buildSlipPrinter(config: AgentConfig, logger: Logger): SlipPrinter | undefined {
  if (config.slipPrinterName !== undefined) {
    return createSlipWindowsPrinter({ scriptPath: path.join(scriptsDir(), 'print-slip.ps1'),
      printerName: config.slipPrinterName, tempDir: config.tempDir, run: createPowerShellRunner(),
      timeoutMs: config.printBudgetMs, logger });
  }
  if (config.slipPrinterIppUrl !== undefined) {
    return createSlipIppPrinter({ printerUrl: config.slipPrinterIppUrl,
      mediaSource: config.slipPrintMediaSource ?? 'main', http: lanHttp, timeoutMs: config.printBudgetMs });
  }
  return undefined;
}

function hostOf(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).hostname;
  } catch {
    return undefined;
  }
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function run(): Promise<number> {
  guardStdio([process.stdout, process.stderr]);
  const envPath = process.env.SCANNER_AGENT_ENV ?? path.resolve(process.cwd(), '.env');

  let config: AgentConfig;
  try {
    config = loadConfig(envPath);
  } catch (e) {
    // ⚠️ ここは logger がまだ無い。設定が読めないのだから当然。stderr に日本語で出す。
    process.stderr.write(`\n設定を読み込めませんでした。\n${e instanceof Error ? e.message : String(e)}\n\n`);
    process.stderr.write(`設定ファイル: ${envPath}\n`);
    return 1;
  }

  const consoleMirror = consoleMirrorWanted(process.platform, process.stdout.isTTY === true, process.env);
  const logger = createLogger({
    dir: config.logDir,
    level: config.logLevel,
    retentionDays: config.logRetentionDays,
    redact: [config.scannerKey()],
    ...(consoleMirror ? {} : { mirror: () => {} }),
  });
  if (!consoleMirror) {
    process.stdout.write(`リサイクルナビ代理: 動いています。ログは ${config.logDir} に書いています。この窓は閉じないでください。\n`);
  }
  logger.prune();

  for (const script of requiredScripts(config)) {
    if (!existsSync(script)) {
      const message =
        `必要なスクリプトがありません: ${script}\n` +
        'インストールが不完全です。scripts/ フォルダごと配置し直してください。';
      logger.error('missing_script', { script });
      process.stderr.write(`\n${message}\n\n`);
      return 1;
    }
  }

  // 本番は一台・一プロセス。コピーした別ディレクトリ／手動起動も poll の前に止める。
  const instanceLock = config.agentEnvironment === 'production' ? await acquireSingleInstance() : undefined;
  try {
    const state = createAgentState();
    const temp = createTempFiles(config.tempDir);
    const swept = await temp.sweepStale(STALE_TEMP_MS);
    if (swept > 0) logger.info('stale_temp_swept', { files: swept });

    const api = createApiClient({ config, logger, sleep });

    const buildRuntime = (runtimeConfig: AgentConfig) => {
      const scanner = buildScanner(runtimeConfig, logger);
      const printer = buildPrinter(runtimeConfig, logger);
      const copyComposer =
        runtimeConfig.printBackend === 'none'
          ? passthroughCopyComposer
          : createPowerShellCopyComposer({
              scriptPath: path.join(scriptsDir(), 'compose-copy-image.ps1'),
              requestTimeoutMs: runtimeConfig.printBudgetMs,
              run: createPowerShellRunner(),
              readFile: (p) => fsp.readFile(p),
            });
      const runner = createRunner({
        config: runtimeConfig,
        api,
        scanner,
        printer,
        copyComposer,
        temp,
        logger,
        state,
        now: Date.now,
        sleep,
      });
      return { scanner, printer, runner };
    };

    const runtime = buildRuntime(config);
    const applyConfiguration = async (remote: RemoteScannerConfiguration) => {
      const candidateConfig = applyRemoteConfiguration(config, remote);
      const candidate = buildRuntime(candidateConfig);
      const scannerValidation = await candidate.scanner.validateConfiguration?.();
      if (scannerValidation?.ok === false) throw new ConfigError(scannerValidation.code);
      const printerValidation = await candidate.printer.validateConfiguration?.();
      if (printerValidation?.ok === false) throw new ConfigError(printerValidation.code);
      return { scanner: candidate.scanner, runner: candidate.runner };
    };
    const slipPrinter = buildSlipPrinter(config, logger);
    const loop = createPollLoop({
      config,
      api,
      scanner: runtime.scanner,
      runner: runtime.runner,
      ...(slipPrinter === undefined ? {} : {
        slipRunner: createSlipPrintRunner({ api, state, logger,
          journalDir: path.join(config.logDir, 'slip-print-claims',
            createHash('sha256').update(config.apiUrl('/')).digest('hex').slice(0, 16)),
          printer: slipPrinter,
        }),
      }),
      state,
      logger,
      now: Date.now,
      sleep,
      applyConfiguration,
    });

    logger.info('agent_started', {
      version: AGENT_VERSION,
      agentId: config.agentId,
      scanBackend: config.scanBackend,
      printBackend: config.printBackend,
      slipPrint: config.slipPrinterName !== undefined ? 'windows' : config.slipPrinterIppUrl !== undefined ? 'ipp' : 'none',
      dpi: config.scanDpi,
      region: `${config.regionPixels.width}x${config.regionPixels.height}`,
      apiHost: hostOf(config.apiBaseUrl),
    });

    installGuards(logger, loop);
    await loop.start();
    logger.info('agent_stopped', {});
    return 0;
  } finally { instanceLock?.close(); }
}

function installGuards(logger: Logger, loop: PollLoop): void {
  const shutdown = (signal: string) => {
    if (loop.isStopping()) return;
    logger.info('shutdown_requested', { signal });
    loop.stop();
    // 走っている job のアップロードは終わらせる。取りこぼしたスキャンは戻ってこない。
    const timer = setTimeout(() => {
      logger.warn('shutdown_forced', {});
      process.exit(0);
    }, 30_000);
    void loop.drain().then(() => {
      clearTimeout(timer);
      process.exit(0);
    });
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  // 想定外は記録して**続ける**。無人 PC で黙って死ぬのが一番困る。
  process.on('unhandledRejection', (reason: unknown) => {
    logger.error('unhandled_rejection', { detail: reason instanceof Error ? reason.name : 'unknown' });
  });
  process.on('uncaughtException', (err: Error) => {
    logger.error('uncaught_exception', { detail: err.name, stack: err.stack });
    // ここまで来たら状態が信用できない。落ちて再起動されるほうが安全で、
    // かつ「落ちた」がログに残る。NSSM / タスクスケジューラが 5 秒後に起こす。
    process.exit(1);
  });
}

/* c8 ignore start */
if (require.main === module) {
  run()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((e: unknown) => {
      process.stderr.write(`\n代理を起動できませんでした: ${e instanceof Error ? e.message : String(e)}\n`);
      process.exitCode = 1;
    });
}
/* c8 ignore stop */
