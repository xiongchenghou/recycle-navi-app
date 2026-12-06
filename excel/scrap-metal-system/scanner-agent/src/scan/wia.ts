import net from 'node:net';
import { agentError, AgentError } from '../jobs/errors';
import type { Logger } from '../log';
import { lastJsonLine, POWERSHELL_BASE_ARGS, type PowerShellRunner } from '../util/powershell';
import { mmToPixels, type RegionUnits } from './region';
import type {
  HealthCheckOptions,
  HealthResult,
  ScanRequest,
  ScannerBackend,
  ScanResult,
} from './ScannerBackend';

/**
 * WIA 経路。実際の取り込みは `scripts/wia-scan.ps1` が行い、ここは
 * 起動・契約の読み取り・終了コードの翻訳だけを持つ。
 *
 * §0 の調査どおり、この機種で **eSCL は非対応の可能性のほうが高い**ので、
 * こちらが本命になる想定。
 */

export interface WiaOptions {
  scriptPath: string;
  deviceName: string;
  /** probe で採れた厳密な ID。あれば名前照合より優先。 */
  deviceId?: string;
  /** SCAN_DPI でのピクセル。dpi が変われば mm 起点で引き直す。 */
  region: RegionUnits;
  dpi: number;
  requestTimeoutMs: number;
  /** 生存確認用（TCP 接続）。無ければ TCP 判定を省く。 */
  host?: string;
  tcpPort?: number;
}

export interface WiaDeps {
  options: WiaOptions;
  run: PowerShellRunner;
  readFile: (path: string) => Promise<Buffer>;
  logger: Logger;
  tcpProbe?: (host: string, port: number, timeoutMs: number) => Promise<boolean>;
  now?: () => number;
}

export interface WiaDevice {
  name: string;
  deviceId: string;
  description: string;
}

/** TCP は 15 秒ごと、デバイス列挙は 120 秒ごと（PowerShell 起動は Excel と CPU を食い合う）。 */
const DEVICE_ENUMERATION_INTERVAL_MS = 120_000;
const DEVICE_SEEN_TTL_MS = 10 * 60_000;
const TCP_TTL_MS = 60_000;
const TCP_TIMEOUT_MS = 2000;

export function createWiaBackend(deps: WiaDeps): ScannerBackend {
  const { options: opt, run, readFile, logger } = deps;
  const now = deps.now ?? Date.now;
  const tcpProbe = deps.tcpProbe ?? tcpConnectProbe;

  let lastTcpOkAt = Number.NEGATIVE_INFINITY;
  let lastDeviceSeenAt = Number.NEGATIVE_INFINITY;
  let lastEnumeratedAt = Number.NEGATIVE_INFINITY;
  let lastModel: string | undefined;

  function summarise(t: number): HealthResult {
    const tcpFresh = t - lastTcpOkAt <= TCP_TTL_MS;
    const deviceFresh = t - lastDeviceSeenAt <= DEVICE_SEEN_TTL_MS;
    const out: HealthResult = { ok: tcpFresh && deviceFresh };
    if (!out.ok) out.detail = `tcp=${tcpFresh ? 'ok' : 'ng'} device=${deviceFresh ? 'ok' : 'ng'}`;
    if (lastModel) out.model = lastModel;
    return out;
  }

  /** dpi が既定と違うときは mm へ戻してから引き直す（ドライバはピクセルで受ける）。 */
  function extentsFor(dpi: number): RegionUnits {
    if (dpi === opt.dpi) return opt.region;
    const scale = (px: number) => mmToPixels((px / opt.dpi) * 25.4, dpi);
    return {
      xOffset: scale(opt.region.xOffset),
      yOffset: scale(opt.region.yOffset),
      width: scale(opt.region.width),
      height: scale(opt.region.height),
    };
  }

  return {
    name: 'wia',

    async validateConfiguration() {
      const region = extentsFor(opt.dpi);
      try {
        const result = await run(
          [
            ...POWERSHELL_BASE_ARGS,
            opt.scriptPath,
            '-ProbeConfiguration',
            '-DeviceNameMatch',
            opt.deviceName,
            ...(opt.deviceId ? ['-DeviceId', opt.deviceId] : []),
            '-Dpi',
            String(opt.dpi),
            '-XPos',
            String(region.xOffset),
            '-YPos',
            String(region.yOffset),
            '-XExtent',
            String(region.width),
            '-YExtent',
            String(region.height),
          ],
          Math.min(opt.requestTimeoutMs, 20_000)
        );
        if (result.timedOut) {
          return { ok: false, code: 'WIA_CONFIGURATION_CHECK_TIMEOUT', detail: 'probe timed out' };
        }
        const payload = lastJsonLine(result.stdout);
        if (payload?.ok === true && result.code === 0) return { ok: true };
        const exitCode = typeof payload?.code === 'number' ? payload.code : result.code;
        return {
          ok: false,
          code: exitCode === 5 ? 'WIA_CONFIGURATION_UNSUPPORTED' : 'WIA_CONFIGURATION_CHECK_FAILED',
          detail: `probe exit ${exitCode}`,
        };
      } catch (e) {
        return {
          ok: false,
          code: 'WIA_CONFIGURATION_CHECK_FAILED',
          detail: e instanceof Error ? e.name : 'unknown',
        };
      }
    },

    async healthCheck(opts?: HealthCheckOptions): Promise<HealthResult> {
      const t = now();
      if (opt.host) {
        const ok = await tcpProbe(opt.host, opt.tcpPort ?? 80, TCP_TIMEOUT_MS);
        if (ok) lastTcpOkAt = t;
      } else {
        lastTcpOkAt = t; // ホストが分からない構成では TCP 判定を持たない
      }

      // ⚠️ job の最中は列挙しない。PowerShell の起動は重く、Transfer() と重なると
      //    同じ機器へ 2 つの WIA セッションを開きに行くことになる。
      //    直前まで見えていた事実（lastDeviceSeenAt）は 10 分有効なので、飛ばしても判定は続く。
      if (opts?.skipExpensive) {
        return summarise(t);
      }

      if (t - lastEnumeratedAt >= DEVICE_ENUMERATION_INTERVAL_MS) {
        lastEnumeratedAt = t;
        try {
          const devices = await listWiaDevices(run, opt.scriptPath, 20_000);
          const match = devices.find((d) => matches(d, opt));
          if (match) {
            lastDeviceSeenAt = t;
            lastModel = match.name;
          }
        } catch (e) {
          logger.warn('wia_enumeration_failed', { detail: e instanceof AgentError ? e.code : 'unknown' });
        }
      }

      return summarise(t);
    },

    async scan(req: ScanRequest): Promise<ScanResult> {
      const region = extentsFor(req.dpi);
      const args = [
        ...POWERSHELL_BASE_ARGS,
        opt.scriptPath,
        '-Out',
        req.outPath,
        '-DeviceNameMatch',
        opt.deviceName,
        ...(opt.deviceId ? ['-DeviceId', opt.deviceId] : []),
        '-Dpi',
        String(req.dpi),
        '-XPos',
        String(region.xOffset),
        '-YPos',
        String(region.yOffset),
        '-XExtent',
        String(region.width),
        '-YExtent',
        String(region.height),
      ];

      const timeoutMs = Math.max(1000, req.deadline.clamp(opt.requestTimeoutMs));
      const result = await run(args, timeoutMs);

      if (result.timedOut) {
        throw agentError('scan_timeout', `wia-scan.ps1 timed out after ${timeoutMs}ms`);
      }

      const payload = lastJsonLine(result.stdout);
      if (!payload) {
        logger.warn('wia_no_json_line', { exitCode: result.code, stderrLength: result.stderr.length });
        throw agentError('protocol_error', `wia-scan.ps1 produced no JSON line (exit ${result.code})`);
      }

      if (payload.ok !== true) {
        const code = typeof payload.code === 'number' ? payload.code : result.code || 1;
        const message = typeof payload.message === 'string' ? payload.message : '';
        // ⚠️ message は生の Windows エラー文（パスや利用者名が混ざりうる）。
        //    ログ本文には残すが、`/fail` へ送る detail には持ち出さない。
        logger.warn('wia_scan_failed', { exitCode: code });
        throw mapWiaExit(code, message);
      }
      if (result.code !== 0) {
        logger.warn('wia_exit_mismatch', { exitCode: result.code });
      }

      const data = await readFile(req.outPath);
      lastDeviceSeenAt = now();
      if (typeof payload.device === 'string') lastModel = payload.device;

      return {
        data,
        mime: 'image/jpeg',
        info: {
          backend: 'wia',
          dpi: req.dpi,
          // 実際に撮れた画素（スクリプトが $image.Width/$image.Height から採る）
          width: payload.width,
          height: payload.height,
          // ドライバへ設定して読み戻した領域。要求と食い違えば領域が丸められている
          extentWidth: payload.extentWidth,
          extentHeight: payload.extentHeight,
          format: payload.format,
          requestedWidth: region.width,
          requestedHeight: region.height,
        },
      };
    },
  };
}

function matches(d: WiaDevice, opt: WiaOptions): boolean {
  if (opt.deviceId) return d.deviceId === opt.deviceId;
  return d.name.toLowerCase().includes(opt.deviceName.toLowerCase());
}

/**
 * 終了コードの翻訳表（仕様書 §2.3）。
 * message からは cover_open / adf_jam だけを読み取る — それ以外は推測しない。
 */
export function mapWiaExit(code: number, message: string): AgentError {
  const lower = message.toLowerCase();
  switch (code) {
    case 2:
      return agentError('scanner_not_found', 'wia exit 2 (device not matched)');
    case 3:
      return agentError('scanner_unreachable', 'wia exit 3 (connect failed)');
    case 4:
      if (lower.includes('cover') || lower.includes('カバー')) {
        return agentError('cover_open', 'wia exit 4 (cover)');
      }
      if (lower.includes('jam') || lower.includes('紙詰')) {
        return agentError('adf_jam', 'wia exit 4 (jam)');
      }
      return agentError('scanner_busy', 'wia exit 4 (transfer failed)');
    case 5:
      return agentError('region_not_honored', 'wia exit 5 (property set/readback failed)');
    default:
      return agentError('protocol_error', `wia exit ${code}`);
  }
}

export async function listWiaDevices(
  run: PowerShellRunner,
  scriptPath: string,
  timeoutMs: number
): Promise<WiaDevice[]> {
  const result = await run([...POWERSHELL_BASE_ARGS, scriptPath, '-ListDevices'], timeoutMs);
  if (result.timedOut) throw agentError('scan_timeout', 'wia -ListDevices timed out');
  const payload = lastJsonLine(result.stdout);
  if (!payload) throw agentError('protocol_error', `wia -ListDevices produced no JSON (exit ${result.code})`);
  const raw = payload.devices;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((d): WiaDevice | undefined => {
      if (typeof d !== 'object' || d === null) return undefined;
      const o = d as Record<string, unknown>;
      if (typeof o.name !== 'string') return undefined;
      return {
        name: o.name,
        deviceId: typeof o.deviceId === 'string' ? o.deviceId : '',
        description: typeof o.description === 'string' ? o.description : '',
      };
    })
    .filter((d): d is WiaDevice => d !== undefined);
}

/** 単純な TCP 接続の可否。PowerShell を起こさずに機器の生死を見るための安価な手。 */
export function tcpConnectProbe(host: string, port: number, timeoutMs: number): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const socket = new net.Socket();
    const done = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
    socket.connect(port, host);
  });
}
