import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseRegionMm, regionToPixels, regionToUnits, type RegionMm, type RegionUnits } from './scan/region';
import type { RemoteScannerConfiguration } from './api/types';

/**
 * `.env` の読み取りと検証（I/O は `loadConfig` だけ。他は純関数）。
 *
 * dotenv を使わない理由: このファイルは **Windows のメモ帳**で編集される。
 * UTF-8 BOM と CRLF を剥がす必要があり、失敗時のメッセージは
 * 現場の人が動ける**日本語**でなければならない。どうせ文言は自分たちで持つので、
 * 25 行の解析器も自分たちで持つ。
 * zod を使わない理由も同じ — `SCANNER_URL の形式が不正です。例: http://192.168.1.50` が要る。
 */

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export type ScanBackendName = 'escl' | 'wia';
export type PrintBackendName = 'ipp' | 'windows' | 'none';
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface AgentConfig {
  readonly agentEnvironment?: 'local' | 'production';
  readonly apiBaseUrl: string;
  readonly allowInsecureApi: boolean;
  readonly agentId: string;

  readonly scanBackend: ScanBackendName;
  readonly scannerUrl?: string;
  readonly wiaDeviceName: string;
  readonly wiaDeviceId?: string;

  readonly printBackend: PrintBackendName;
  readonly printerIppUrl?: string;
  /** Slip channel is opt-in and independent of identity-copy paper/colour. */
  readonly slipPrinterIppUrl?: string;
  readonly slipPrintMediaSource?: string;
  /**
   * Windows のプリンタ名。書けば伝票は IPP ではなく公式ドライバ経由で刷る（SLIP_PRINTER_IPP_URL より優先）。
   * IPP へ JPEG を直接送るとプリンタ本体の画像処理待ちで遅い（2026-10-13 実測・大王裁定）。
   */
  readonly slipPrinterName?: string;
  readonly windowsPrinterName?: string;
  /**
   * 印刷の色。既定は **color**（大王の裁定 2026-09-05）——控えの紙は装订して独立に
   * 保管され、警察・監査に単独で見られる。証件の色そのものが真偽の手掛かり
   * （在留カードは桃色・免許証は彩色地紋）なので、白黒に落とすと防偽の情報を自分で消す。
   * 遅くなる代償は承知の上（複合機占有が延びる＝速さの改造と綱引き）。
   */
  readonly printColorMode: 'color' | 'monochrome';

  readonly scanDpi: number;
  readonly scanFallbackDpi: number;
  readonly scanRegionMm: RegionMm;
  readonly scanIntent?: string;
  readonly esclMustHonor: boolean;
  readonly scanMaxBytes: number;
  /**
   * 領域が守られなかったとき、全面から札を切り出して救うか。既定 true。
   * false は**調査用**（機器が実際に何を返しているかを生のまま見たいとき）で、
   * 切ると領域を無視する機種では job が `region_not_honored` で落ちる＝機能しない。
   */
  readonly scanAutoCrop: boolean;

  readonly pollIntervalMs: number;
  readonly pollIntervalBusyMs: number;
  readonly scanBudgetMs: number;
  readonly scanFreshnessMs: number;
  readonly printBudgetMs: number;
  readonly uploadTimeoutMs: number;
  readonly httpTimeoutMs: number;

  readonly logDir: string;
  readonly logLevel: LogLevel;
  readonly logRetentionDays: number;
  readonly tempDir: string;

  /** 導出値: eSCL 用（1/300 インチ）。 */
  readonly regionUnits: RegionUnits;
  /** 導出値: WIA 用（SCAN_DPI でのピクセル）。300dpi なら regionUnits と同値。 */
  readonly regionPixels: RegionUnits;

  apiUrl(p: string): string;
  /**
   * 共有鍵。**関数越しにしか出さない** — こうしておくと
   * `JSON.stringify(config)` にも、うっかりログへ設定を丸ごと吐いても載らない。
   */
  scannerKey(): string;
  /**
   * 後端へ名乗る頭。共有鍵なら {@code X-Scanner-Key}、店舗アプリ（第 2 期）が動かしているなら
   * {@code X-Store-Agent-Key}（いま印刷・スキャンの租約を持つ PC だけ後端が通す）。
   */
  authHeaders(): Record<string, string>;
}

export interface BuildOptions {
  hostname: () => string;
  tmpdir: () => string;
  platform?: () => string;
}

// ── .env の解析 ────────────────────────────────────────────────────────────

export function parseEnvFile(content: string): Record<string, string> {
  const withoutBom = content.charCodeAt(0) === 0xfeff ? content.slice(1) : content;
  const out: Record<string, string> = {};
  const lines = withoutBom.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const raw = (lines[i] ?? '').trim();
    if (raw === '' || raw.startsWith('#')) continue;

    const line = raw.startsWith('export ') ? raw.slice('export '.length).trim() : raw;
    const eq = line.indexOf('=');
    if (eq <= 0) {
      throw new ConfigError(
        `.env の ${i + 1} 行目が「キー=値」の形になっていません。\n` +
          '説明を書く行は先頭に # を付けてください。'
      );
    }
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    // 引用符で囲まれていれば中身をそのまま採る。
    // 囲まれていない値からは行末コメントを剥がさない（共有鍵に # が入りうるため）。
    if (value.length >= 2) {
      const head = value[0];
      const tail = value[value.length - 1];
      if ((head === '"' && tail === '"') || (head === "'" && tail === "'")) {
        value = value.slice(1, -1);
      }
    }
    out[key] = value;
  }
  return out;
}

// ── 検証ヘルパ ─────────────────────────────────────────────────────────────

type Env = Readonly<Record<string, string | undefined>>;

/** HTTP ヘッダにそのまま載せられる文字（空白を除く半角の表示文字）。 */
const HEADER_SAFE = /^[\x21-\x7e]+$/;

function required(env: Env, key: string, hint: string): string {
  const v = env[key];
  if (v === undefined || v.trim() === '') {
    throw new ConfigError(`必須の設定 ${key} が .env にありません。${hint}`);
  }
  return v.trim();
}

function optional(env: Env, key: string): string | undefined {
  const v = env[key];
  if (v === undefined || v.trim() === '') return undefined;
  return v.trim();
}

function num(env: Env, key: string, fallback: number): number {
  const v = optional(env, key);
  if (v === undefined) return fallback;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) {
    throw new ConfigError(`${key} は正の数で指定してください（今の値: ${v}）。`);
  }
  return n;
}

function bool(env: Env, key: string, fallback: boolean): boolean {
  const v = optional(env, key);
  if (v === undefined) return fallback;
  const lower = v.toLowerCase();
  if (lower === 'true' || lower === '1' || lower === 'yes') return true;
  if (lower === 'false' || lower === '0' || lower === 'no') return false;
  throw new ConfigError(`${key} は true か false で指定してください（今の値: ${v}）。`);
}

function httpUrl(value: string, key: string, example: string): string {
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    throw new ConfigError(`${key} の形式が不正です。例: ${example}`);
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new ConfigError(`${key} は http:// か https:// で始めてください。例: ${example}`);
  }
  return value.replace(/\/+$/, '');
}

// ── 組み立て ───────────────────────────────────────────────────────────────

export function buildConfig(env: Env, opts: BuildOptions): AgentConfig {
  const apiBaseUrlRaw = required(env, 'API_BASE_URL', '例: https://api.recycle-navi.co.jp/api');
  const allowInsecureApi = bool(env, 'ALLOW_INSECURE_API', false);
  let apiUrlParsed: URL;
  try {
    apiUrlParsed = new URL(apiBaseUrlRaw);
  } catch {
    throw new ConfigError('API_BASE_URL の形式が不正です。例: https://api.recycle-navi.co.jp/api');
  }
  if (apiUrlParsed.protocol !== 'https:' && !allowInsecureApi) {
    throw new ConfigError(
      'API_BASE_URL は https:// で始めてください（社外へ免許証の画像を送る経路なので暗号化必須）。' +
        '開発機で意図的に平文にする場合のみ ALLOW_INSECURE_API=true を併記してください。'
    );
  }
  const apiBaseUrl = apiBaseUrlRaw.replace(/\/+$/, '');

  // 大王 2026-09-28: 本番は事務所 Windows 一台だけ。Mac は本機のテスト後端だけ。
  // AGENT_ID や ALLOW_INSECURE_API で実際の OS/計算機名を代用しない。
  const configuredEnvironment = optional(env, 'AGENT_ENVIRONMENT');
  if (!configuredEnvironment && apiUrlParsed.origin === 'https://api.recycle-navi.co.jp') {
    throw new ConfigError('事務所旧版からの更新: .env に AGENT_ENVIRONMENT=production と OFFICE_WINDOWS_HOSTNAME を追加し、local 設定確認を通してから旧代理を停止してください。値・共有鍵は表示しません。');
  }
  const agentEnvironment = configuredEnvironment ?? 'local';
  if (agentEnvironment !== 'local' && agentEnvironment !== 'production') {
    throw new ConfigError('AGENT_ENVIRONMENT は local / production のどちらかにしてください。');
  }
  if (agentEnvironment === 'production') {
    if ((opts.platform?.() ?? process.platform) !== 'win32') {
      throw new ConfigError('本番代理は事務所 Windows 専用です。Mac は local の本機テスト後端だけ使用できます。');
    }
    const officeHost = required(env, 'OFFICE_WINDOWS_HOSTNAME', '事務所 Windows の実際のコンピューター名');
    if (officeHost.toLowerCase() !== opts.hostname().toLowerCase()) {
      throw new ConfigError('OFFICE_WINDOWS_HOSTNAME とこの PC の実際の名前が一致しません。事務所 Windows で確認してください。');
    }
    if (apiUrlParsed.origin !== 'https://api.recycle-navi.co.jp'
      || apiUrlParsed.pathname.replace(/\/+$/, '') !== '/api'
      || apiUrlParsed.username || apiUrlParsed.password || apiUrlParsed.search || apiUrlParsed.hash) {
      throw new ConfigError('本番 API_BASE_URL は https://api.recycle-navi.co.jp/api だけ使用できます。');
    }
  } else if (!['localhost', '127.0.0.1', '[::1]'].includes(apiUrlParsed.hostname)
    || !['http:', 'https:'].includes(apiUrlParsed.protocol)
    || apiUrlParsed.username || apiUrlParsed.password) {
    throw new ConfigError('local 代理は localhost / 127.0.0.1 / [::1] の本機テスト後端だけ使用できます。本番・LAN 後端には接続しません。');
  }

  // 店舗アプリ（第 2 期）が動かすときは、共有鍵の代わりに店舗アプリの端末の鍵を使う（.env には空の行だけ・値は環境変数で渡る）
  const storeAgentKey = optional(env, 'STORE_AGENT_KEY');
  const scannerAgentKey = storeAgentKey ?? required(
    env,
    'SCANNER_AGENT_KEY',
    'サーバー側の SCANNER_AGENT_KEY と同じ値を貼り付けてください（この値はログにも出力されません）。'
  );
  const authHeaderName = storeAgentKey ? 'X-Store-Agent-Key' : 'X-Scanner-Key';

  const scanBackendRaw = required(
    env,
    'SCAN_BACKEND',
    'escl か wia を指定してください。どちらかは `npm run probe` の結果で決めます（既定値はありません）。'
  );
  if (scanBackendRaw !== 'escl' && scanBackendRaw !== 'wia') {
    throw new ConfigError(`SCAN_BACKEND は escl か wia です（今の値: ${scanBackendRaw}）。`);
  }
  const scanBackend: ScanBackendName = scanBackendRaw;

  const scannerUrl =
    scanBackend === 'escl'
      ? httpUrl(
          required(env, 'SCANNER_URL', '例: http://192.168.1.50（末尾のスラッシュも /eSCL も付けない）'),
          'SCANNER_URL',
          'http://192.168.1.50'
        )
      : optional(env, 'SCANNER_URL');

  const printBackendRaw = optional(env, 'PRINT_BACKEND') ?? 'ipp';
  if (printBackendRaw !== 'ipp' && printBackendRaw !== 'windows' && printBackendRaw !== 'none') {
    throw new ConfigError(
      `PRINT_BACKEND は ipp / windows / none のいずれかです（今の値: ${printBackendRaw}）。`
    );
  }
  const printBackend: PrintBackendName = printBackendRaw;

  const printerIppUrl =
    printBackend === 'ipp'
      ? required(env, 'PRINTER_IPP_URL', '例: ipp://192.168.1.50:631/ipp/print')
      : optional(env, 'PRINTER_IPP_URL');

  const logLevelRaw = optional(env, 'LOG_LEVEL') ?? 'info';
  if (!['debug', 'info', 'warn', 'error'].includes(logLevelRaw)) {
    throw new ConfigError(
      `LOG_LEVEL は debug / info / warn / error のいずれかです（今の値: ${logLevelRaw}）。`
    );
  }
  const logLevel = logLevelRaw as LogLevel;

  const scanDpi = num(env, 'SCAN_DPI', 300);
  let scanRegionMm: RegionMm;
  try {
    scanRegionMm = parseRegionMm(optional(env, 'SCAN_REGION_MM') ?? '0,0,100,70');
  } catch (e) {
    throw new ConfigError(e instanceof Error ? e.message : String(e));
  }

  const printColorModeRaw = optional(env, 'PRINT_COLOR_MODE') ?? 'color';
  if (printColorModeRaw !== 'color' && printColorModeRaw !== 'monochrome') {
    throw new ConfigError('PRINT_COLOR_MODE は color / monochrome のいずれかです。');
  }

  // 🔴 共有鍵と識別名は HTTP ヘッダに載る。ASCII 以外（漢字の計算機名・全角文字・空白）は fetch が送る前に例外を投げ、
  //    ログには「通信できない」としか残らない（2026-10-13 事務所 PC 実測: 計算機名が漢字で poll が全部失敗）。起動時に言う。
  const agentId = optional(env, 'AGENT_ID') ?? opts.hostname();
  if (!HEADER_SAFE.test(agentId)) {
    throw new ConfigError('代理の識別名（AGENT_ID、未設定ならこの PC の名前）に英数字・記号以外が含まれています。.env に AGENT_ID=OFFICE-PC のように半角英数字で書いてください。');
  }
  if (!HEADER_SAFE.test(scannerAgentKey)) {
    throw new ConfigError('SCANNER_AGENT_KEY に半角英数字・記号以外（全角文字・空白など）が含まれています。サーバーと同じ値を貼り付け直してください（値は表示しません）。');
  }

  const cfg: AgentConfig = {
    agentEnvironment,
    apiBaseUrl,
    allowInsecureApi,
    agentId,

    scanBackend,
    ...(scannerUrl === undefined ? {} : { scannerUrl }),
    wiaDeviceName: optional(env, 'WIA_DEVICE_NAME') ?? 'EPSON PX-M791FT',
    ...pick('wiaDeviceId', optional(env, 'WIA_DEVICE_ID')),

    printBackend,
    ...pick('printerIppUrl', printerIppUrl),
    ...pick('slipPrinterIppUrl', optional(env, 'SLIP_PRINTER_IPP_URL')),
    slipPrintMediaSource: optional(env, 'SLIP_PRINT_MEDIA_SOURCE') ?? 'main',
    ...pick('slipPrinterName', optional(env, 'SLIP_PRINTER_NAME')),
    ...pick('windowsPrinterName', optional(env, 'WINDOWS_PRINTER_NAME')),
    printColorMode: printColorModeRaw,

    scanDpi,
    scanFallbackDpi: num(env, 'SCAN_FALLBACK_DPI', 200),
    scanRegionMm,
    ...pick('scanIntent', optional(env, 'SCAN_INTENT')),
    esclMustHonor: bool(env, 'ESCL_MUST_HONOR', false),
    scanMaxBytes: num(env, 'SCAN_MAX_BYTES', 2_800_000),
    scanAutoCrop: bool(env, 'SCAN_AUTO_CROP', true),

    // 待機中の巡回間隔。これは **1日あたりの本番DB書き込み回数**を直接決める
    // （poll は1行の心跳 upsert）。3000ms = 約 28,800 回/日。
    // 下げれば claim が速くなり書き込みが増える。上げればその逆。
    // 画面のオフライン判定が 30 秒なので、そこが動かせない天井。
    pollIntervalMs: num(env, 'POLL_INTERVAL_MS', 3000),
    pollIntervalBusyMs: num(env, 'POLL_INTERVAL_BUSY_MS', 5000),
    scanBudgetMs: num(env, 'SCAN_BUDGET_MS', 110_000),
    /**
     * 押してから物理走査までに許す最大の遅れ。**これを過ぎたら読まずに落とす。**
     *
     * 🔴 走査予算(110 秒)とは別物。予算は「諦めるまで」で、こちらは
     * 「原稿台の中身がまだ同じだと信じてよい時間」。複合機が塞がっていると
     * 代理は 2/4/8 秒おきに再試行し続けるので、予算だけだと**押してから 2 分近く後**に
     * 撮ることがある —— そのとき台に載っているのは次の客の証件でありうる。
     *
     * 既定 40 秒: これを超える待ちはオーナーが「遅い」と切り捨てる領域なので、
     * 打ち切っても業務上失うものが無い（速さの要望と同じ向き）。
     */
    scanFreshnessMs: num(env, 'SCAN_FRESHNESS_MS', 40_000),
    printBudgetMs: num(env, 'PRINT_BUDGET_MS', 25_000),
    uploadTimeoutMs: num(env, 'UPLOAD_TIMEOUT_MS', 45_000),
    httpTimeoutMs: num(env, 'HTTP_TIMEOUT_MS', 10_000),

    logDir: optional(env, 'LOG_DIR') ?? path.resolve(process.cwd(), 'logs'),
    logLevel,
    logRetentionDays: num(env, 'LOG_RETENTION_DAYS', 30),
    tempDir: optional(env, 'TEMP_DIR') ?? path.join(opts.tmpdir(), 'recycle-navi-scanner'),

    regionUnits: regionToUnits(scanRegionMm),
    regionPixels: regionToPixels(scanRegionMm, scanDpi),

    apiUrl(p: string) {
      return `${apiBaseUrl}/${p.replace(/^\/+/, '')}`;
    },
    scannerKey() {
      return scannerAgentKey;
    },
    authHeaders() {
      return { [authHeaderName]: scannerAgentKey };
    },
  };
  return cfg;
}

/** 接続先・共有鍵・領域は端末ローカルのまま、会社共通の2項目だけ差し替える。 */
export function applyRemoteConfiguration(
  base: AgentConfig,
  remote: RemoteScannerConfiguration
): AgentConfig {
  if (![200, 300, 600].includes(remote.scanDpi)) {
    throw new ConfigError('remote scan dpi is unsupported');
  }
  if (remote.printColorMode !== 'color' && remote.printColorMode !== 'monochrome') {
    throw new ConfigError('remote print color mode is unsupported');
  }
  if (!Number.isInteger(remote.version) || remote.version < 1) {
    throw new ConfigError('remote configuration version is invalid');
  }
  return {
    ...base,
    scanDpi: remote.scanDpi,
    printColorMode: remote.printColorMode,
    regionPixels: regionToPixels(base.scanRegionMm, remote.scanDpi),
  };
}

/** exactOptionalPropertyTypes のもとで「値があるときだけ載せる」ための小道具。 */
function pick<K extends string>(
  key: K,
  value: string | undefined
): Record<K, string> | Record<string, never> {
  return value === undefined ? {} : ({ [key]: value } as Record<K, string>);
}

/** 実際に `.env` を読む唯一の入口。 */
export function loadConfig(envPath: string): AgentConfig {
  let content: string;
  try {
    content = fs.readFileSync(envPath, 'utf8');
  } catch {
    throw new ConfigError(
      `設定ファイルが見つかりません: ${envPath}\n` +
        '.env.example をコピーして .env を作り、サーバーと同じ SCANNER_AGENT_KEY を貼り付けてください。'
    );
  }
  const fileEnv = parseEnvFile(content);
  // 一時的な上書きのため、プロセス環境を .env より優先する。
  // ⚠️ ただし **.env に既に書かれているキーだけ**。無条件に取り込むと、
  //    `TEMP_DIR` や `LOG_DIR` のような一般的な名前の環境変数が
  //    設定した覚えのないまま代理の動作を変えてしまう。
  const merged: Record<string, string | undefined> = { ...fileEnv };
  for (const [k, v] of Object.entries(process.env)) {
    if (k in fileEnv && v !== undefined && v !== '') merged[k] = v;
  }
  return buildConfig(merged, { hostname: () => os.hostname(), tmpdir: () => os.tmpdir() });
}
