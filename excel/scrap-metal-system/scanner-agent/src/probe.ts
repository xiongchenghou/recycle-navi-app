import { promises as fs, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseEnvFile } from './config';
import { parseJpegInfo } from './image/jpegInfo';
import { createDeadline } from './jobs/deadline';
import { isAgentError } from './jobs/errors';
import { createLogger } from './log';
import { lanHttp, type LanHttp } from './net/lanHttp';
import {
  buildGetPrinterAttributes,
  decodeResponse,
  findValues,
  isSuccess,
  statusName,
} from './print/ippCodec';
import { createIppPrinter, ippUrlToHttp } from './print/ipp';
import { createWindowsPrinter } from './print/windowsPrint';
import { createEsclBackend, fetchCapabilities } from './scan/escl';
import { parseRegionMm, regionToPixels, regionToUnits } from './scan/region';
import { createWiaBackend, listWiaDevices } from './scan/wia';
import { createPowerShellRunner } from './util/powershell';
import { AGENT_VERSION } from './version';

/**
 * 現場での診断 CLI。**サーバーには一切接続せず、何もアップロードしない。**
 *
 * 段取り（規劃書 §5.4 / §5.5）:
 *   1. `--scanner http://IP`  … 80/443/8080 で eSCL を探す
 *   2. `--printer ipp://IP:631/ipp/print` … Get-Printer-Attributes
 *   3. `--wia-list`           … WIA の機器一覧
 *   4. `--calibrate`          … 100dpi で全面を1枚。原点の角を目で決める
 *   5. `--scan-test`          … 実寸で1枚。氏名/住所/有効期限が読めるか目視
 *   6. `--print-test`         … A4 が1枚出るか
 * 最後に **貼り付けるだけの .env 断片**を出す。
 */

export const PROBE_USAGE = `recycle-navi スキャン代理 診断ツール v${AGENT_VERSION}

使い方:
  npm run probe -- --scanner http://192.168.1.50 --printer ipp://192.168.1.50:631/ipp/print
  npm run probe -- --wia-list
  npm run probe -- --calibrate --out C:\\temp\\platen.jpg
  npm run probe -- --scan-test --out C:\\temp\\test.jpg
  npm run probe -- --print-test --out C:\\temp\\test.jpg

オプション:
  --scanner <URL>     eSCL を探す複合機の URL（例: http://192.168.1.50）
  --printer <URL>     IPP のあて先（例: ipp://192.168.1.50:631/ipp/print）
  --wia-list          この PC に登録されている WIA 機器を一覧する（Windows のみ）
  --calibrate         100dpi で原稿台の全面を1枚読む（原点の角を決めるため）
  --card-at <px,py>   --calibrate の画像で免許証の左上が在った画素位置
  --preview-dpi <n>   --calibrate の解像度（既定 100）
  --scan-test         設定どおりの領域で1枚読む（目視確認用）
  --print-test        --out の画像を1枚印刷する
  --out <パス>        画像の書き出し先／印刷する画像
  --help              この説明

このツールはサーバーへ接続せず、画像を送信しません。診断だけを行います。`;

export interface ProbeArgs {
  help: boolean;
  scanner?: string;
  printer?: string;
  wiaList: boolean;
  calibrate: boolean;
  scanTest: boolean;
  printTest: boolean;
  out?: string;
  cardAt?: { px: number; py: number };
  previewDpi?: number;
}

const VALUE_FLAGS = new Set(['--scanner', '--printer', '--out', '--card-at', '--preview-dpi']);
const BOOL_FLAGS = new Set(['--wia-list', '--calibrate', '--scan-test', '--print-test', '--help', '-h']);

export function parseProbeArgs(argv: string[]): ProbeArgs {
  const args: ProbeArgs = {
    help: argv.length === 0,
    wiaList: false,
    calibrate: false,
    scanTest: false,
    printTest: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i] ?? '';
    if (VALUE_FLAGS.has(flag)) {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new Error(`${flag} には値が必要です。例: ${exampleFor(flag)}`);
      }
      i++;
      switch (flag) {
        case '--scanner':
          args.scanner = value;
          break;
        case '--printer':
          args.printer = value;
          break;
        case '--out':
          args.out = value;
          break;
        case '--card-at': {
          const m = /^(\d+)\s*,\s*(\d+)$/.exec(value);
          if (!m) throw new Error('--card-at は px,py の形で指定してください。例: --card-at 120,240');
          args.cardAt = { px: Number(m[1]), py: Number(m[2]) };
          break;
        }
        case '--preview-dpi': {
          const n = Number(value);
          if (!Number.isFinite(n) || n <= 0) throw new Error('--preview-dpi は正の数で指定してください。');
          args.previewDpi = n;
          break;
        }
      }
      continue;
    }
    if (BOOL_FLAGS.has(flag)) {
      if (flag === '--help' || flag === '-h') args.help = true;
      if (flag === '--wia-list') args.wiaList = true;
      if (flag === '--calibrate') args.calibrate = true;
      if (flag === '--scan-test') args.scanTest = true;
      if (flag === '--print-test') args.printTest = true;
      continue;
    }
    throw new Error(`知らないオプションです: ${flag}\n\n${PROBE_USAGE}`);
  }
  return args;
}

function exampleFor(flag: string): string {
  switch (flag) {
    case '--scanner':
      return '--scanner http://192.168.1.50';
    case '--printer':
      return '--printer ipp://192.168.1.50:631/ipp/print';
    case '--out':
      return '--out C:\\temp\\test.jpg';
    case '--card-at':
      return '--card-at 120,240';
    default:
      return '--preview-dpi 100';
  }
}

export interface Recommendation {
  scanBackend: 'escl' | 'wia';
  scannerUrl?: string;
  printBackend: 'ipp' | 'windows' | 'none';
  printerIppUrl?: string;
  wiaDeviceName?: string;
  esclMustHonor?: boolean;
  scanRegionMm?: string;
}

/** 機器設定だけの断片。接続環境・共有鍵を変更／初期化しない。 */
export function recommendationBlock(r: Recommendation): string {
  const lines = [
    '# ── ここから .env へ貼り付け ──────────────────────────────',
    '# 接続環境・API_BASE_URL・共有鍵は WINDOWS-INSTALL-zh.md に従い別に設定してください。',
    '# SCANNER_AGENT_KEY=（大王だけが記入。既存の鍵を空欄で上書きしない）',
    `SCAN_BACKEND=${r.scanBackend}`,
  ];
  if (r.scanBackend === 'escl' && r.scannerUrl) lines.push(`SCANNER_URL=${r.scannerUrl}`);
  if (r.scanBackend === 'wia' && r.wiaDeviceName) lines.push(`WIA_DEVICE_NAME=${r.wiaDeviceName}`);
  lines.push(`PRINT_BACKEND=${r.printBackend}`);
  if (r.printBackend === 'ipp' && r.printerIppUrl) lines.push(`PRINTER_IPP_URL=${r.printerIppUrl}`);
  // 判った場合は false も明示する — 「試したうえで不要だった」と「試していない」は別。
  if (r.esclMustHonor !== undefined) lines.push(`ESCL_MUST_HONOR=${r.esclMustHonor}`);
  if (r.scanRegionMm) lines.push(`SCAN_REGION_MM=${r.scanRegionMm}`);
  lines.push('# ── ここまで ─────────────────────────────────────────');
  return lines.join('\n');
}

// ── 実行部 ─────────────────────────────────────────────────────────────────

const HTTP_TIMEOUT_MS = 8000;
const SCAN_TIMEOUT_MS = 120_000;

function say(line = ''): void {
  process.stdout.write(`${line}\n`);
}

const probeLogger = createLogger({
  dir: path.resolve(process.cwd(), 'logs'),
  level: 'warn',
  retentionDays: 30,
  redact: [],
  mirror: () => {},
});

/** `probeEscl` が eSCL を見つけられなかったときの結果。`baseUrl` と排他。 */
export interface EsclProbeResult {
  baseUrl?: string;
  /**
   * 見つからなかった理由。
   * - `unreachable` … どの候補ポートからも一度も応答が無かった。機器に到達すらできていない。
   *   eSCL に対応しているかどうかは**何も分かっていない**（WIA を勧めてはいけない）。
   * - `unsupported`  … 少なくとも1つの候補から HTTP 応答が返った（＝機器には到達できた）が、
   *   eSCL としては読めなかった。ここで初めて「非対応」と言ってよい。
   */
  unavailableReason?: 'unreachable' | 'unsupported';
}

/** 応答が一度も返らなかったとき。まだ何も分かっていない — WIA を勧めない。 */
export const ESCL_UNREACHABLE_NOTE: readonly string[] = [
  '  → 複合機に到達できませんでした（eSCL に対応しているかどうかはまだ分かりません）。',
  '     電源が入っているか、同じネットワークに繋がっているかを確認してください。',
  '     スリープ中の複合機は ping を1回打つか、操作パネルに触れると起きることがあります。',
  '     起こしてから、もう一度このコマンドを実行してください。',
];

/** 応答は返ったが eSCL が無かったとき。ここでだけ WIA を勧めてよい。 */
export const ESCL_UNSUPPORTED_NOTE: readonly string[] = [
  '  → eSCL 非対応。WIA 経路へ進んでください（SCAN_BACKEND=wia）。',
  '     Epson Scan 2 ユーティリティでネットワークスキャナーを登録するか、',
  '     Windows の設定からこの複合機を WSD デバイスとして追加してください。',
];

/**
 * 80 / 443 / 8080 の総当たり。ここが「eSCL か WIA か」の分かれ道。
 *
 * 🔴 **「応答が無い」と「非対応という応答」は別物。** 寝ている機器や電源が入っていない機器は
 * 接続そのものが失敗する（ECONNREFUSED / EHOSTUNREACH / ENETUNREACH / ETIMEDOUT / ENOTFOUND /
 * EAI_AGAIN / abort など）。これは eSCL に対応しているかどうかについて**何の証拠にもならない**のに、
 * 以前はここを「非対応」と同じ扱いにしていた —— 起こしていないだけの機器を見て
 * 「WIA へ進んでください」と出し、現場が要らないドライバ導入に迷い込んだ実例がある。
 * `http` は既定で本物の `lanHttp` を使うが、テストからは差し替えられる
 * （候補に固定ポート 443 を含むため、実ソケットでの検証は現実的でない）。
 */
export async function probeEscl(host: string, http: LanHttp = lanHttp): Promise<EsclProbeResult> {
  const parsed = new URL(host.includes('://') ? host : `http://${host}`);
  const candidates = [
    `http://${parsed.hostname}:${parsed.port || '80'}`,
    `https://${parsed.hostname}:443`,
    `http://${parsed.hostname}:8080`,
  ];

  say('■ eSCL（AirScan）の確認');
  // どれか1つでも HTTP 応答が返れば「機器には到達できた」証拠になる。lanHttp は接続そのものが
  // 失敗したときしか例外を投げない（HTTP 404/403/500 は例外にならず通常どおり resolve する）ので、
  // catch に来た時点で「その候補には到達できなかった」と分かる。
  let reached = false;
  for (const base of candidates) {
    try {
      const res = await fetchCapabilities(http, base, HTTP_TIMEOUT_MS);
      reached = true;
      if (res.status !== 200 || !res.capabilities) {
        say(`  ${base} … HTTP ${res.status}`);
        continue;
      }
      const c = res.capabilities;
      const p = c.platen;
      say(`  ${base} … OK`);
      say(`    機種            : ${c.makeAndModel ?? '(不明)'} / ${c.manufacturer ?? '(不明)'}`);
      say(`    eSCL 版         : ${c.version ?? '(不明)'}`);
      if (p) {
        say(
          `    原稿台の最大    : ${p.maxWidth ?? '?'} x ${p.maxHeight ?? '?'} (1/300インチ) = ${mm(p.maxWidth)} x ${mm(p.maxHeight)} mm`
        );
        say(`    カラーモード    : ${p.colorModes.join(', ') || '(申告なし)'}`);
        say(`    形式            : ${p.documentFormats.join(', ') || '(申告なし)'}`);
        say(
          `    DocumentFormatExt: ${c.supportsDocumentFormatExt ? 'あり（送信する）' : 'なし（送信しない）'}`
        );
        say(
          `    解像度          : ${p.discreteResolutions.map((r) => `${r.x}x${r.y}`).join(', ') || '(申告なし)'}`
        );
        say(`    Intent          : ${p.intents.join(', ') || '(申告なし)'}`);
      }
      say(`    ADF             : ${c.hasAdf ? 'あり' : 'なし'}`);
      return { baseUrl: base };
    } catch (e) {
      if (isAgentError(e)) {
        // 応答は返ってきた（HTTP 200）が、eSCL の中身として読めなかった。
        // 機器には到達できているので、これも「到達した」扱いにする。
        reached = true;
        say(`  ${base} … 応答はありましたが eSCL として読み取れません（${e.message}）`);
        continue;
      }
      say(`  ${base} … 接続できません（${e instanceof Error ? e.message : 'unknown'}）`);
    }
  }

  if (!reached) {
    for (const line of ESCL_UNREACHABLE_NOTE) say(line);
    return { unavailableReason: 'unreachable' };
  }
  for (const line of ESCL_UNSUPPORTED_NOTE) say(line);
  return { unavailableReason: 'unsupported' };
}

function mm(units: number | undefined): string {
  return units === undefined ? '?' : ((units / 300) * 25.4).toFixed(0);
}

async function probeIpp(printerUrl: string): Promise<{ formats: string[]; ok: boolean }> {
  say();
  say('■ IPP（AirPrint 印刷）の確認');
  for (const secure of [false, true]) {
    try {
      const res = await lanHttp({
        url: ippUrlToHttp(printerUrl, secure),
        method: 'POST',
        headers: { 'Content-Type': 'application/ipp' },
        body: buildGetPrinterAttributes({ printerUri: printerUrl, requestId: 1 }),
        timeoutMs: HTTP_TIMEOUT_MS,
      });
      if (res.status === 426 && !secure) {
        say('  HTTP 426 → IPPS(https) で再試行します');
        continue;
      }
      if (res.status !== 200) {
        say(`  HTTP ${res.status}`);
        return { formats: [], ok: false };
      }
      const ipp = decodeResponse(res.body);
      if (!isSuccess(ipp.statusCode)) {
        say(`  IPP ${statusName(ipp.statusCode)}`);
        return { formats: [], ok: false };
      }
      const formats = findValues(ipp, 'document-format-supported').map(String);
      say(`  機種            : ${findValues(ipp, 'printer-make-and-model').join(', ') || '(不明)'}`);
      say(
        `  状態            : ${findValues(ipp, 'printer-state').join(', ')} / ${findValues(ipp, 'printer-state-reasons').join(', ')}`
      );
      say(`  ジョブ受付       : ${findValues(ipp, 'printer-is-accepting-jobs').join(', ')}`);
      say(`  用紙の既定       : ${findValues(ipp, 'media-default').join(', ')}`);
      say(`  print-scaling    : ${findValues(ipp, 'print-scaling-supported').join(', ') || '(申告なし)'}`);
      say(`  IPP 版          : ${findValues(ipp, 'ipp-versions-supported').join(', ')}`);
      say(`  対応形式         : ${formats.join(', ')}`);
      if (formats.includes('image/jpeg')) {
        say('    → image/jpeg あり。最短経路（無変換）で印刷できます。');
      } else if (formats.includes('application/pdf')) {
        say('    → application/pdf のみ。A4 一枚の PDF に自動で包みます。');
      } else {
        say('    → どちらも無し。PRINT_BACKEND=windows を使ってください。');
      }
      return { formats, ok: true };
    } catch (e) {
      say(`  接続できません（${e instanceof Error ? e.message : 'unknown'}）`);
      return { formats: [], ok: false };
    }
  }
  return { formats: [], ok: false };
}

async function probeWia(): Promise<string | undefined> {
  say();
  say('■ WIA 機器の一覧（Windows のみ）');
  const script = path.resolve(__dirname, '..', 'scripts', 'wia-scan.ps1');
  try {
    const devices = await listWiaDevices(createPowerShellRunner(), script, 30_000);
    if (devices.length === 0) {
      say('  登録された WIA 機器はありません。');
      say('  Epson Scan 2 ユーティリティで追加するか、WSD デバイスとして追加してください。');
      return undefined;
    }
    for (const d of devices) {
      say(`  名称     : ${d.name}`);
      say(`  DeviceID : ${d.deviceId}`);
      say(`  説明     : ${d.description}`);
      say();
    }
    return devices[0]?.name;
  } catch (e) {
    say(`  一覧を取得できません（${e instanceof Error ? e.message : 'unknown'}）`);
    say('  この PC は Windows ですか？ PowerShell は動きますか？');
    return undefined;
  }
}

export interface ScanOutcome {
  bytes: number;
  /** 要求した画素数（この dpi でのピクセル）。 */
  requested: { width: number; height: number };
  /** **書き出した JPEG を実際に測った**画素数。読めなければ undefined。 */
  actual?: { width: number; height: number };
  /** actual が requested の ±20% 以内か。actual が読めなければ false。 */
  honored: boolean;
}

/** 領域が守られたかの判定。runner の VALIDATE と同じ許容幅。 */
export function withinTolerance(actual: number, requested: number, tolerance = 0.2): boolean {
  if (requested <= 0) return false;
  return Math.abs(actual - requested) / requested <= tolerance;
}

export async function runScan(
  esclBase: string | undefined,
  wiaDeviceName: string | undefined,
  dpi: number,
  regionMm: string,
  outPath: string,
  mustHonor = false
): Promise<ScanOutcome> {
  // 🔴 このツールは診断用で、使うのは現場の非開発者。WIA(PowerShell) は Windows 専用なので、
  //    他の OS でここへ来ると `wia-scan.ps1` の起動自体に失敗し「exit 127・JSON行なし」という
  //    現場の人には読めないエラーになる。実際に起動する前に、はっきり日本語で言う。
  if (!esclBase && process.platform !== 'win32') {
    throw new Error(
      `WIA 経路は Windows 専用です。このPC（${process.platform}）では動作しません。` +
        ' Windows の実機で実行するか、eSCL 対応機なら --scanner か .env の SCAN_BACKEND=escl / SCANNER_URL を設定してください。'
    );
  }
  const region = parseRegionMm(regionMm);
  const pixels = regionToPixels(region, dpi);
  const backend = esclBase
    ? createEsclBackend({
        options: {
          baseUrl: esclBase,
          region: regionToUnits(region),
          dpi,
          mustHonor,
          requestTimeoutMs: 30_000,
        },
        http: lanHttp,
        logger: probeLogger,
        sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      })
    : createWiaBackend({
        options: {
          scriptPath: path.resolve(__dirname, '..', 'scripts', 'wia-scan.ps1'),
          // --wia-list で見つかった実物の名前を使う。見つかっていなければ既定の機種名。
          deviceName: wiaDeviceName ?? 'EPSON PX-M791FT',
          region: pixels,
          dpi,
          requestTimeoutMs: SCAN_TIMEOUT_MS,
        },
        run: createPowerShellRunner(),
        readFile: (p) => fs.readFile(p),
        logger: probeLogger,
      });

  const result = await backend.scan({
    jobId: 0,
    dpi,
    outPath,
    deadline: createDeadline(SCAN_TIMEOUT_MS, Date.now),
  });
  await fs.writeFile(outPath, result.data);

  // 🔴 **撮れた画像そのものを測る。**
  //    backend の info は「何を頼んだか（eSCL）」または「ドライバが読み戻した設定値（WIA）」で、
  //    どちらも「実際に何が撮れたか」ではない。ここで測らないと、
  //    「要求 1181×827、読み戻し 1181×827」と表示されたまま全面スキャンが通る。
  let actual: { width: number; height: number } | undefined;
  try {
    const info = parseJpegInfo(result.data);
    actual = { width: info.width, height: info.height };
  } catch {
    actual = undefined;
  }

  const honored =
    actual !== undefined &&
    withinTolerance(actual.width, pixels.width) &&
    withinTolerance(actual.height, pixels.height);

  say(`  書き出し : ${outPath}`);
  say(`  サイズ   : ${result.data.length.toLocaleString()} バイト`);
  say(`  要求寸法 : ${pixels.width} x ${pixels.height} px @${dpi}dpi`);
  say(`  実寸法   : ${actual ? `${actual.width} x ${actual.height} px` : '(JPEG として読めません)'}`);
  say(`  判定     : ${honored ? '一致（領域が守られています）' : '⚠️ 不一致（領域が守られていません）'}`);
  say(`  参考     : ${JSON.stringify(result.info ?? {})}`);

  return {
    bytes: result.data.length,
    requested: { width: pixels.width, height: pixels.height },
    ...(actual === undefined ? {} : { actual }),
    honored,
  };
}

export async function main(argv: string[]): Promise<number> {
  let args: ProbeArgs;
  try {
    args = parseProbeArgs(argv);
  } catch (e) {
    say(e instanceof Error ? e.message : String(e));
    return 2;
  }
  if (args.help) {
    say(PROBE_USAGE);
    return 0;
  }

  say(`recycle-navi スキャン代理 診断 v${AGENT_VERSION}`);
  say('（このツールはサーバーに接続せず、画像を送信しません）');
  say();

  let esclBase: string | undefined;
  if (args.scanner) {
    const found = await probeEscl(args.scanner);
    esclBase = found.baseUrl;
  } else {
    // 🔴 defect: --scanner を付け忘れると、.env に SCAN_BACKEND=escl / SCANNER_URL が
    //    書いてあっても無視して WIA(PowerShell) 側へ落ちていた。SCAN_REGION_MM と同じく、
    //    「明示が無ければ .env を信じる」に揃える（接続確認はしない — 動かなければ
    //    このあとの --calibrate / --scan-test の失敗として通常どおり報告される）。
    esclBase = esclBaseFromEnv();
    if (esclBase) {
      say('■ eSCL（AirScan）の確認');
      say(`  --scanner の指定が無いため、.env の SCAN_BACKEND=escl / SCANNER_URL を使います: ${esclBase}`);
    }
  }

  let formats: string[] = [];
  if (args.printer) {
    formats = (await probeIpp(args.printer)).formats;
  }

  let wiaName: string | undefined;
  if (args.wiaList || (args.scanner && !esclBase)) {
    wiaName = await probeWia();
  }

  const previewDpi = args.previewDpi ?? 100;
  const out = args.out ?? path.resolve(process.cwd(), 'probe-out.jpg');

  if (args.calibrate) {
    say();
    say('■ 原点キャリブレーション');
    if (args.cardAt) {
      // px → mm。安全のため 5mm 手前から始める。
      const xMm = Math.max(0, (args.cardAt.px / previewDpi) * 25.4 - 5);
      const yMm = Math.max(0, (args.cardAt.py / previewDpi) * 25.4 - 5);
      say(`  免許証の左上が (${args.cardAt.px}, ${args.cardAt.py}) px @${previewDpi}dpi なので:`);
      say(`  SCAN_REGION_MM=${xMm.toFixed(0)},${yMm.toFixed(0)},100,70`);
      say('  これを .env に貼ってから --scan-test で枠内に収まるか確認してください。');
    } else {
      say(`  ${previewDpi}dpi で原稿台の全面を1枚読み込みます。`);
      say('  免許証を「矢印のある角」に置いて、ふたを閉めてから実行してください。');
      try {
        await runScan(esclBase, wiaName, previewDpi, '0,0,216,297', out);
        say('  画像を開いて、免許証がどの角に写っているか確認してください。');
        say('  左上なら SCAN_REGION_MM=0,0,100,70 のままで大丈夫です。');
        say('  別の角なら、その左上の画素位置を読み取って');
        say(`  npm run probe -- --calibrate --card-at <px>,<py> --preview-dpi ${previewDpi}`);
      } catch (e) {
        say(`  失敗しました: ${e instanceof Error ? e.message : 'unknown'}`);
      }
    }
  }

  let scanTest: ScanTestVerdict = 'not-run';
  if (args.scanTest) {
    say();
    say('■ スキャンテスト');
    // 🔴 **本番が使う枠で試す。** ここを既定値で固定すると、--calibrate で
    //    校正した枠を一度も検証しないまま「目視 OK」を出すことになり、
    //    校正手順そのものが無意味になる。
    const configured = readConfiguredRegion();
    say(`  読み取り枠 : ${configured.value}（${configured.source}）`);
    try {
      if (esclBase) {
        // 🔴 **MustHonor は両方試す。** 参考実装2つで扱いが割れていて（sane-airscan は
        //    出さない / stapelberg は出す）、どちらが要るかは機器ごとに違う。
        //    「既定で撮れるなら余計な属性は足さない」ので、まず off から。
        say('  ① pwg:MustHonor なし で1枚読みます');
        const plain = await runScan(esclBase, wiaName, 300, configured.value, out, false);

        const honorOut = withSuffix(out, '-musthonor');
        say();
        say('  ② pwg:MustHonor="true" 付き で1枚読みます');
        const honored = await runScan(esclBase, wiaName, 300, configured.value, honorOut, true);

        say();
        if (plain.honored) {
          scanTest = 'plain';
          say('  → 既定（MustHonor なし）で領域が守られました。ESCL_MUST_HONOR は不要です。');
          say(`     目視する画像: ${out}`);
        } else if (honored.honored) {
          scanTest = 'musthonor';
          say('  → MustHonor を付けたときだけ領域が守られました。**ESCL_MUST_HONOR=true が必要です。**');
          say(`     目視する画像: ${honorOut}`);
        } else {
          // R4 の待避経路。ここに来たら、この機種では領域指定が効かない。
          scanTest = 'neither';
          say('  🔴 どちらの変種でも領域が守られませんでした（R4）。');
          say(`     要求 ${plain.requested.width}x${plain.requested.height} px に対し、`);
          say(`     なし = ${fmtSize(plain.actual)} / あり = ${fmtSize(honored.actual)}`);
          say('     この機種は ScanRegion を無視しています。ただし代理は全面から免許証を');
          say('     探して切り出し、横向きに立ててから送るので、このまま運用できます。');
          say('     切り出せなかったときは全面を黙って保存せず、その場で失敗させます。');
          say('     上の画像は切り出し前の生の全面です（代理が保存するのは切り出した後）。');
          say('     機種名だけは報告してください（同じ機種が他店にも入るため）。');
        }
      } else {
        const outcome = await runScan(esclBase, wiaName, 300, configured.value, out);
        scanTest = outcome.honored ? 'plain' : 'neither';
        if (!outcome.honored) {
          say('  🔴 領域が守られていません（R4）。WIA ドライバが XEXTENT/YEXTENT を');
          say('     丸めた可能性があります。代理は全面から免許証を切り出して送るので');
          say('     このまま運用できますが、機種名は報告してください。');
        }
      }
      say();
      say('  画像を開いて 氏名・住所・有効期限 が読めること、四辺に余白があることを確認してください。');
    } catch (e) {
      scanTest = 'failed';
      say(`  失敗しました: ${e instanceof Error ? e.message : 'unknown'}`);
    }
  }

  if (args.printTest) {
    say();
    say('■ 印刷テスト');
    try {
      const data = await fs.readFile(out);
      // 🔴 defect と対称: --printer を省略しても、.env の PRINT_BACKEND=ipp / PRINTER_IPP_URL が
      //    あれば無視しない（無ければ今までどおり windows(PowerShell) 経路へ落ちる）。
      const printerUrl = args.printer ?? printerIppUrlFromEnv();
      if (!args.printer && printerUrl) {
        say(
          `  --printer の指定が無いため、.env の PRINT_BACKEND=ipp / PRINTER_IPP_URL を使います: ${printerUrl}`
        );
      }
      const printer = printerUrl
        ? createIppPrinter({
            options: { printerUrl, colorMode: 'monochrome', requestTimeoutMs: 25_000 },
            http: lanHttp,
            logger: probeLogger,
          })
        : createWindowsPrinter({
            options: {
              scriptPath: path.resolve(__dirname, '..', 'scripts', 'print-image.ps1'),
              // 現場確認用の試し刷りは白黒でよい（本番判定はこの値に従わない・
              // config.ts の既定 color とは無関係の、診断だけの選択）。
              colorMode: 'monochrome',
              requestTimeoutMs: 25_000,
            },
            run: createPowerShellRunner(),
            logger: probeLogger,
          });
      const outcome = await printer.print({
        jobId: 0,
        side: 'FRONT',
        data,
        mime: 'image/jpeg',
        imagePath: out,
        deadline: createDeadline(25_000, Date.now),
      });
      say(outcome.printed ? '  A4 が1枚出ましたか？' : `  失敗: ${outcome.printError}`);
    } catch (e) {
      say(`  失敗しました: ${e instanceof Error ? e.message : 'unknown'}`);
    }
  }

  say();
  say('■ 設定の提案');
  // ⚠️ 「まだ試していない」と「試したが決まらなかった」を混同しないこと。
  //    R4（どちらの変種でも領域が守られなかった）で「--scan-test を実行すれば決まります」
  //    と出すと、6行上の R4 の警告と正面から矛盾する。probe は現場の門なので、
  //    ここで矛盾した指示を出すと出張が1回増える。
  if (esclBase) {
    for (const line of mustHonorNote(scanTest)) say(line);
  }
  const esclMustHonor = mustHonorFor(scanTest);
  say(
    recommendationBlock({
      scanBackend: esclBase ? 'escl' : 'wia',
      ...(esclBase ? { scannerUrl: esclBase } : {}),
      printBackend: args.printer && formats.length > 0 ? 'ipp' : 'windows',
      ...(args.printer ? { printerIppUrl: args.printer } : {}),
      ...(wiaName ? { wiaDeviceName: wiaName } : {}),
      ...(esclMustHonor === undefined ? {} : { esclMustHonor }),
    })
  );
  return 0;
}

/** `--scan-test` が何を突き止めたか。「未実行」と「実行したが決まらない」は別物。 */
export type ScanTestVerdict = 'not-run' | 'plain' | 'musthonor' | 'neither' | 'failed';

/** 提案ブロックに `ESCL_MUST_HONOR` を載せるか、載せるならどちらか。 */
export function mustHonorFor(verdict: ScanTestVerdict): boolean | undefined {
  if (verdict === 'plain') return false;
  if (verdict === 'musthonor') return true;
  return undefined; // not-run / neither / failed — 勝手に決めない
}

/** 提案ブロックの直前に出す一言。判定ごとに**違うことを言う**。 */
export function mustHonorNote(verdict: ScanTestVerdict): string[] {
  switch (verdict) {
    case 'not-run':
      return ['  ※ ESCL_MUST_HONOR は --scan-test を実行すると自動で決まります。'];
    case 'neither':
      return [
        '  🔴 ESCL_MUST_HONOR は入れていません — どちらの変種でも領域が守られなかったためです。',
        '     この値をどちらに設定しても解決しません。代理側が全面から免許証を切り出すので',
        '     このまま運用できます（SCAN_AUTO_CROP=true が既定）。1 枚読んで、保存された画像が',
        '     免許証だけになっているかを確かめたうえで、機種名を報告してください。',
      ];
    case 'failed':
      return [
        '  ※ ESCL_MUST_HONOR は未確定です（--scan-test が失敗したため）。',
        '     上のエラーを解消してから --scan-test をやり直してください。',
      ];
    case 'plain':
    case 'musthonor':
      return [];
  }
}

export const DEFAULT_SCAN_REGION_MM = '0,0,100,70';

export interface ConfiguredRegion {
  value: string;
  source: string;
}

/**
 * `--scan-test` が使う枠を決める（純関数側は `pickRegion`）。
 *
 * 🔴 校正した枠で試さなければ、目視の合否は**本番が使わない枠**についての合否になる。
 * それでは `--calibrate` を挟む意味が無い。
 * ただし probe は `.env` を**要求しない**（診断だけの道具なので、設定前でも走る）。
 * 読めれば使い、読めなければ既定へ落ちて、どちらを使ったかを必ず表示する。
 */
export function pickRegion(env: Record<string, string> | undefined, envPath: string): ConfiguredRegion {
  const raw = env?.SCAN_REGION_MM?.trim();
  if (raw === undefined || raw === '') {
    return { value: DEFAULT_SCAN_REGION_MM, source: `既定値。${envPath} に SCAN_REGION_MM がありません` };
  }
  try {
    parseRegionMm(raw); // 形が壊れていれば既定へ落とす
    return { value: raw, source: `${envPath} の SCAN_REGION_MM` };
  } catch {
    return { value: DEFAULT_SCAN_REGION_MM, source: `既定値。${envPath} の SCAN_REGION_MM が不正です` };
  }
}

/** `.env` を読む唯一の入口（`SCANNER_AGENT_ENV` があればそちらを優先）。読めなければ `env: undefined`。 */
function readEnvFile(): { env: Record<string, string> | undefined; envPath: string } {
  const envPath = process.env.SCANNER_AGENT_ENV ?? path.resolve(process.cwd(), '.env');
  try {
    return { env: parseEnvFile(readFileSync(envPath, 'utf8')), envPath };
  } catch {
    return { env: undefined, envPath };
  }
}

function readConfiguredRegion(): ConfiguredRegion {
  const { env, envPath } = readEnvFile();
  if (env === undefined) {
    return { value: DEFAULT_SCAN_REGION_MM, source: `既定値。${envPath} を読めません` };
  }
  return pickRegion(env, envPath);
}

/**
 * `--scanner` を省略したとき、`--calibrate`/`--scan-test` が使う eSCL のベース URL を
 * `.env` から拾う（純関数）。`SCAN_BACKEND=escl` かつ `SCANNER_URL` があるときだけ返す —
 * `.env` が wia を指しているのに黙って escl へ倒すと、今度は逆方向の誤診断になる。
 *
 * 🔴 **ここでは接続確認をしない**（`probeEscl` は呼ばない）。`--scan-test` は元々 `.env` を
 * 要求しない設計で、`SCAN_REGION_MM`（`pickRegion`）も同じく「読めれば信じる」扱いなので、
 * それに合わせた。書いてある URL が動かなければ、このあと `runScan` 側の失敗として
 * 普段どおり「失敗しました: ...」に報告される。
 */
export function esclBaseFromEnvValues(env: Record<string, string> | undefined): string | undefined {
  if (env?.SCAN_BACKEND !== 'escl') return undefined;
  const url = env.SCANNER_URL?.trim();
  return url ? url : undefined;
}

function esclBaseFromEnv(): string | undefined {
  return esclBaseFromEnvValues(readEnvFile().env);
}

/** `--printer` を省略したとき、`--print-test` が使う IPP のあて先を `.env` から拾う（純関数）。 */
export function printerIppUrlFromEnvValues(env: Record<string, string> | undefined): string | undefined {
  if (env?.PRINT_BACKEND !== 'ipp') return undefined;
  const url = env.PRINTER_IPP_URL?.trim();
  return url ? url : undefined;
}

function printerIppUrlFromEnv(): string | undefined {
  return printerIppUrlFromEnvValues(readEnvFile().env);
}

/** `C:\temp\test.jpg` + `-musthonor` → `C:\temp\test-musthonor.jpg` */
export function withSuffix(filePath: string, suffix: string): string {
  const dot = filePath.lastIndexOf('.');
  const slash = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
  if (dot <= slash) return `${filePath}${suffix}`;
  return `${filePath.slice(0, dot)}${suffix}${filePath.slice(dot)}`;
}

function fmtSize(size: { width: number; height: number } | undefined): string {
  return size ? `${size.width}x${size.height}` : '(読めません)';
}

/* c8 ignore start */
if (require.main === module) {
  main(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((e: unknown) => {
      say(`診断中に想定外のエラーが起きました: ${e instanceof Error ? e.message : String(e)}`);
      process.exitCode = 1;
    });
}
/* c8 ignore stop */
