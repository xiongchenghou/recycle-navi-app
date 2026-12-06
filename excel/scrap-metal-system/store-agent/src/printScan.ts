import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * 打印・扫描モジュール = 今の scanner-agent をそのまま子プロセスで動かす（第 2 期）。
 *
 * <ul>
 *   <li>設定はサーバーの {@code PRINT_SCAN} の settings（後端 `StoreAgentModule` と同じ名前）から .env を組む。
 *       端末の鍵は .env に書かず、子の環境変数 {@code STORE_AGENT_KEY} でだけ渡す（.env には空の行）</li>
 *   <li>🔴 動かすのはサーバーが ACTIVE（租約を持つ）と言った時だけ。STANDBY・OFF になったら止める</li>
 *   <li>落ちたら間を空けて起こし直す（5 秒から倍々・最大 60 秒）</li>
 * </ul>
 */
export const SETTING_TO_ENV: Readonly<Record<string, string>> = {
  scanBackend: 'SCAN_BACKEND',
  scannerUrl: 'SCANNER_URL',
  wiaDeviceName: 'WIA_DEVICE_NAME',
  wiaDeviceId: 'WIA_DEVICE_ID',
  printBackend: 'PRINT_BACKEND',
  printerIppUrl: 'PRINTER_IPP_URL',
  windowsPrinterName: 'WINDOWS_PRINTER_NAME',
  slipPrinterIppUrl: 'SLIP_PRINTER_IPP_URL',
  slipPrinterName: 'SLIP_PRINTER_NAME',
  slipPrintMediaSource: 'SLIP_PRINT_MEDIA_SOURCE',
};

export interface ScannerEnvContext {
  apiBase: string;
  production: boolean;
  hostname: string;
  terminalId: string;
  logDir: string;
  tempDir: string;
}

export type EnvResult = { ok: true; content: string } | { ok: false; missing: string[] };

/** 改行や「=」の無い 1 行の値だけ通す（.env を壊させない） */
function safeValue(v: string): string | null {
  const t = v.trim();
  return t && !/[\r\n]/.test(t) ? t : null;
}

export function buildScannerEnv(settings: Record<string, string>, ctx: ScannerEnvContext): EnvResult {
  const vals: Record<string, string> = {};
  for (const [name, envName] of Object.entries(SETTING_TO_ENV)) {
    const v = settings[name] !== undefined ? safeValue(settings[name] ?? '') : null;
    if (v) vals[envName] = v;
  }
  const missing: string[] = [];
  if (!vals.SCAN_BACKEND) missing.push('scanBackend');
  if (vals.SCAN_BACKEND === 'escl' && !vals.SCANNER_URL) missing.push('scannerUrl');
  const print = vals.PRINT_BACKEND ?? 'ipp';
  if (print === 'ipp' && !vals.PRINTER_IPP_URL) missing.push('printerIppUrl');
  if (print === 'windows' && !vals.WINDOWS_PRINTER_NAME) missing.push('windowsPrinterName');
  if (missing.length) return { ok: false, missing };

  const lines = [
    '# 店舗アプリが組んだ設定（手で直さない・サーバーの「設定 → 店舗アプリ」で直す）',
    `AGENT_ENVIRONMENT=${ctx.production ? 'production' : 'local'}`,
    `API_BASE_URL=${ctx.apiBase}`,
    ...(ctx.production ? [] : ['ALLOW_INSECURE_API=true']),
    // 1 台だけの約束はサーバーの租約が守る（裁定 34）。ここはこの PC 自身の名前
    `OFFICE_WINDOWS_HOSTNAME=${ctx.hostname}`,
    // 計算機名が漢字だと HTTP の頭に載らない（scanner-agent の 2026-10-13 の事故）ので、ASCII の名前を付ける
    `AGENT_ID=STORE-${ctx.terminalId.replace(/[^0-9a-fA-F]/g, '').slice(0, 12).toUpperCase()}`,
    'STORE_AGENT_KEY=',
    `LOG_DIR=${ctx.logDir}`,
    `TEMP_DIR=${ctx.tempDir}`,
    ...Object.entries(vals).map(([k, v]) => `${k}=${v}`),
  ];
  return { ok: true, content: lines.join('\n') + '\n' };
}

export type PrintScanState = 'STOPPED' | 'STARTING' | 'RUNNING' | 'RESTARTING';

export interface ProcessSpawner {
  (command: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv }): ChildProcess;
}

export class PrintScanRunner {
  private child: ChildProcess | null = null;
  private wanted = false;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private backoffMs = 5_000;
  private envKey = '';
  private terminalKey = '';
  state: PrintScanState = 'STOPPED';
  lastError: string | null = null;

  constructor(
    private readonly scannerDir: string,
    private readonly envFile: string,
    private readonly nodePath: string = process.execPath,
    private readonly doSpawn: ProcessSpawner = (c, a, o) => spawn(c, a, { ...o, windowsHide: true, stdio: 'ignore' }),
  ) {}

  /**
   * 動かす（同じ設定・同じ鍵ならそのまま・どちらか違えば入れ直す）。
   * 鍵は .env に入らないので、設定だけ比べると換機・鍵の作り直しの後も子が古い鍵のまま 401 を受け続ける
   */
  start(envContent: string, terminalKey: string): void {
    const key = envContent;
    this.wanted = true;
    if (this.child && this.envKey === key && this.terminalKey === terminalKey) return;
    fs.mkdirSync(path.dirname(this.envFile), { recursive: true });
    fs.writeFileSync(this.envFile, envContent, { encoding: 'utf8', mode: 0o600 });
    this.envKey = key;
    this.terminalKey = terminalKey;
    if (this.child) {
      this.kill();   // exit で起こし直す
      return;
    }
    this.launch();
  }

  /** 止める（起こし直さない） */
  stop(): void {
    this.wanted = false;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
    this.kill();
    if (!this.child) this.state = 'STOPPED';
  }

  private launch(): void {
    this.state = 'STARTING';
    const child = this.doSpawn(this.nodePath, [path.join(this.scannerDir, 'dist', 'main.js')], {
      cwd: this.scannerDir,
      env: { ...process.env, SCANNER_AGENT_ENV: this.envFile, STORE_AGENT_KEY: this.terminalKey },
    });
    this.child = child;
    child.once('spawn', () => {
      if (this.child === child) {
        this.state = 'RUNNING';
        this.backoffMs = 5_000;
      }
    });
    child.once('error', () => {
      this.lastError = 'スキャナ代理を起こせませんでした';
    });
    child.once('exit', (code) => {
      if (this.child !== child) return;
      this.child = null;
      if (!this.wanted) {
        this.state = 'STOPPED';
        return;
      }
      if (code !== 0 && code !== null) this.lastError = `スキャナ代理が止まりました（終了コード ${code}）`;
      this.state = 'RESTARTING';
      const wait = this.backoffMs;
      this.backoffMs = Math.min(this.backoffMs * 2, 60_000);
      this.restartTimer = setTimeout(() => {
        this.restartTimer = null;
        if (this.wanted && !this.child) this.launch();
      }, wait);
    });
  }

  private kill(): void {
    if (this.child && this.child.exitCode === null) this.child.kill();
  }
}
