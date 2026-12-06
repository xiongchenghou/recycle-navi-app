import os from 'node:os';
import path from 'node:path';

/**
 * 店舗アプリが書く場所。🔴 プログラム（インストール先）と分ける —— 入れ直してもここは残り、鍵と記録が消えない。
 * Windows は利用者ごとの %LOCALAPPDATA%（登録後に自動で動く方式＝その人の権限で動くため・大王 2026-11-13「1」）。
 */
export interface StorePaths {
  dataDir: string;
  keyFile: string;
  logDir: string;
  scannerEnvFile: string;
  scannerLogDir: string;
  scannerTempDir: string;
}

export function storePaths(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): StorePaths {
  const base = env.STORE_APP_DATA_DIR
    ?? (platform === 'win32'
      ? path.join(env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'RecycleNavi', 'StoreApp')
      : path.join(os.homedir(), '.recycle-navi-store'));
  return {
    dataDir: base,
    keyFile: path.join(base, 'terminal.key'),
    logDir: path.join(base, 'logs'),
    scannerEnvFile: path.join(base, 'scanner-agent.env'),
    scannerLogDir: path.join(base, 'logs', 'scanner'),
    scannerTempDir: path.join(base, 'tmp', 'scanner'),
  };
}
