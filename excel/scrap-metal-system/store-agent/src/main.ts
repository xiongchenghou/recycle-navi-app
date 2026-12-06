import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { StoreApi } from './api';
import { StoreDaemon, type Logger } from './daemon';
import { fileKeyStore } from './keyStore';
import { legacyScannerState, type LegacyState } from './legacy';
import { storePaths } from './paths';
import { PrintScanRunner } from './printScan';
import { appSettings } from './settings';
import { startUi } from './ui';

/**
 * 店舗アプリの入口。Windows では利用者がサインインした時に計画タスクが起こす（大王 2026-11-13「1」）。
 * 二重起動は本機の画面のポートで止める（2 つ目は既存の画面を開いて終わる）。
 */
function version(): string {
  try {
    return (JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8')) as { version: string }).version;
  } catch {
    return '0.0.0';
  }
}

function fileLogger(dir: string): Logger {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'store-agent.log');
  const write = (level: string, msg: string) => {
    const line = `${new Date().toISOString()} ${level} ${msg}\n`;
    try {
      if (fs.existsSync(file) && fs.statSync(file).size > 5 * 1024 * 1024) fs.renameSync(file, `${file}.1`);
      fs.appendFileSync(file, line);
    } catch { /* 書けなくても動き続ける */ }
    process.stdout.write(line);
  };
  return { info: m => write('INFO', m), warn: m => write('WARN', m) };
}

function openBrowser(url: string): void {
  if (process.platform === 'win32') execFile('cmd.exe', ['/c', 'start', '""', url], { windowsHide: true }, () => {});
}

/** PowerShell を 15 秒ごとに起こさない（1 分は前の答えを使う） */
function cachedLegacy(): () => Promise<LegacyState> {
  let at = 0;
  let last: LegacyState = 'unknown';
  return async () => {
    if (Date.now() - at > 60_000) {
      last = await legacyScannerState();
      at = Date.now();
    }
    return last;
  };
}

async function main(): Promise<number> {
  const settings = appSettings();
  const paths = storePaths();
  const log = fileLogger(paths.logDir);
  const url = `http://127.0.0.1:${settings.uiPort}/`;
  const scannerDir = process.env.STORE_APP_SCANNER_AGENT_DIR ?? path.join(__dirname, '..', '..', 'scanner-agent');
  const daemon = new StoreDaemon({
    api: new StoreApi(settings.apiBase),
    keys: fileKeyStore(paths.keyFile),
    runner: new PrintScanRunner(scannerDir, paths.scannerEnvFile),
    paths,
    settings,
    version: version(),
    legacy: cachedLegacy(),
    log,
  });
  try {
    await startUi({ port: settings.uiPort, view: () => daemon.view(), enroll: c => daemon.enroll(c) });
  } catch {
    log.warn('店舗アプリはもう動いています。画面を開きます');
    openBrowser(url);
    return 0;
  }
  log.info(`店舗アプリ ${version()} を起動しました（${settings.production ? '正式' : '試験'}・画面 ${url}）`);
  await daemon.boot();
  if (!daemon.view().enrolled) openBrowser(url);
  const shutdown = () => { daemon.stop(); process.exit(0); };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  return -1;   // 動き続ける
}

main().then(code => { if (code >= 0) process.exit(code); }, (e: unknown) => {
  process.stderr.write(`店舗アプリを起動できませんでした: ${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(1);
});
