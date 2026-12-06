import { URL } from 'node:url';
import { agentError, classifyLanError, isAgentError } from '../jobs/errors';
import type { Logger } from '../log';
import { headerValue, type LanHttp } from '../net/lanHttp';
import type { EsclCapabilities } from './esclXml';
import { buildScanSettingsXml, isReadyState, parseCapabilities, parseStatus } from './esclXml';
import { clampRegionUnits, unitsToMm, type RegionUnits } from './region';
import type { HealthResult, ScanRequest, ScannerBackend, ScanResult } from './ScannerBackend';

/**
 * eSCL の HTTP 手順。純粋な XML 部分は `esclXml.ts`、TLS の緩和は `net/lanHttp.ts`。
 * 再試行回数は sane-airscan の定数に合わせてある（高解像度の1枚目は本当に 30 秒かかる）。
 */

/** NextDocument 以外。sane-airscan の ESCL_RETRY_ATTEMPTS。 */
export const ESCL_RETRY_ATTEMPTS = 10;
/** NextDocument。sane-airscan の ESCL_RETRY_ATTEMPTS_LOAD。 */
export const ESCL_RETRY_ATTEMPTS_LOAD = 30;
export const ESCL_RETRY_PAUSE_MS = 1000;
/** 原稿台は1枚。壊れた機器が無限に返してきても止まるように上限を置く。 */
const MAX_PAGES = 4;

export interface EsclOptions {
  baseUrl: string;
  region: RegionUnits;
  dpi: number;
  colorMode?: string;
  intent?: string;
  mustHonor: boolean;
  requestTimeoutMs: number;
}

export interface EsclDeps {
  options: EsclOptions;
  http: LanHttp;
  logger: Logger;
  sleep: (ms: number) => Promise<void>;
}

/**
 * `Location` は信用できない。**パスだけ**を採って、設定側の scheme/host/port を付け直す。
 * 実在する壊れ方: `http://[fe80/eSCL/ScanJobs/4060`（IPv6 リンクローカルの書き損じ）、
 * 別セグメントのホスト名、素のパス。
 */
export function rewriteLocation(baseUrl: string, location: string | undefined): string {
  if (!location || location.trim() === '') {
    throw agentError('protocol_error', 'ScanJobs returned 201 without a Location header');
  }
  const raw = location.trim();
  const base = new URL(baseUrl);
  let path: string;
  try {
    const parsed = new URL(raw, baseUrl);
    path = `${parsed.pathname}${parsed.search}`;
  } catch {
    // URL として壊れている。`://` の後ろの最初の `/` からをパスとみなす。
    const schemeAt = raw.indexOf('://');
    const rest = schemeAt >= 0 ? raw.slice(schemeAt + 3) : raw;
    const slashAt = rest.indexOf('/');
    path = slashAt >= 0 ? rest.slice(slashAt) : `/${rest}`;
  }
  return `${base.origin}${path}`;
}

export function createEsclBackend(deps: EsclDeps): ScannerBackend {
  const { options: opt, http, logger, sleep } = deps;
  const base = opt.baseUrl.replace(/\/+$/, '');
  let cachedCaps: EsclCapabilities | undefined;

  async function request(
    path: string,
    init: { method?: string; body?: string; headers?: Record<string, string> },
    timeoutMs: number
  ) {
    try {
      return await http({
        url: path.startsWith('http') ? path : `${base}${path}`,
        method: init.method ?? 'GET',
        ...(init.headers ? { headers: init.headers } : {}),
        ...(init.body === undefined ? {} : { body: init.body }),
        timeoutMs,
      });
    } catch (e) {
      throw classifyLanError(e, 'escl');
    }
  }

  function budget(req: ScanRequest): number {
    const ms = req.deadline.clamp(opt.requestTimeoutMs);
    if (ms <= 0) throw agentError('scan_timeout', 'job budget exhausted');
    return ms;
  }

  async function loadCapabilities(timeoutMs: number): Promise<EsclCapabilities> {
    if (cachedCaps) return cachedCaps;
    const res = await request('/eSCL/ScannerCapabilities', {}, timeoutMs);
    if (res.status === 404) {
      throw agentError('scanner_not_found', 'eSCL not supported (404 on ScannerCapabilities)');
    }
    if (res.status !== 200) {
      throw agentError('scanner_unreachable', `capabilities http ${res.status}`);
    }
    cachedCaps = parseCapabilities(res.body.toString('utf8'));
    return cachedCaps;
  }

  async function readStatus(timeoutMs: number) {
    const res = await request('/eSCL/ScannerStatus', {}, timeoutMs);
    if (res.status === 404) {
      throw agentError('scanner_not_found', 'eSCL not supported (404 on ScannerStatus)');
    }
    if (res.status !== 200) throw agentError('scanner_unreachable', `status http ${res.status}`);
    return parseStatus(res.body.toString('utf8'));
  }

  return {
    name: 'escl',

    async validateConfiguration() {
      try {
        const caps = await loadCapabilities(opt.requestTimeoutMs);
        const platen = caps.platen;
        if (!platen) {
          return { ok: false, code: 'ESCL_PLATEN_UNAVAILABLE', detail: 'platen capability missing' };
        }
        if (
          platen.colorModes.length > 0 &&
          !platen.colorModes.some((mode) => mode.toUpperCase() === 'RGB24')
        ) {
          return { ok: false, code: 'ESCL_COLOR_UNSUPPORTED', detail: 'RGB24 unavailable' };
        }
        if (
          platen.discreteResolutions.length > 0 &&
          !platen.discreteResolutions.some((r) => r.x === opt.dpi && r.y === opt.dpi)
        ) {
          return { ok: false, code: 'ESCL_DPI_UNSUPPORTED', detail: 'dpi unavailable' };
        }
        if (
          (platen.maxOpticalXResolution !== undefined && opt.dpi > platen.maxOpticalXResolution) ||
          (platen.maxOpticalYResolution !== undefined && opt.dpi > platen.maxOpticalYResolution)
        ) {
          return { ok: false, code: 'ESCL_DPI_ABOVE_OPTICAL_MAX', detail: 'dpi above optical maximum' };
        }
        if (
          (platen.maxWidth !== undefined && opt.region.xOffset + opt.region.width > platen.maxWidth) ||
          (platen.maxHeight !== undefined && opt.region.yOffset + opt.region.height > platen.maxHeight)
        ) {
          return { ok: false, code: 'ESCL_REGION_UNSUPPORTED', detail: 'scan region outside platen' };
        }
        return { ok: true };
      } catch (e) {
        const err = isAgentError(e) ? e : classifyLanError(e, 'escl configuration');
        return { ok: false, code: 'ESCL_CONFIGURATION_CHECK_FAILED', detail: err.code };
      }
    },

    async healthCheck(): Promise<HealthResult> {
      try {
        const status = await readStatus(opt.requestTimeoutMs);
        const caps = await loadCapabilities(opt.requestTimeoutMs).catch(() => undefined);
        const out: HealthResult = { ok: isReadyState(status.state) };
        if (!out.ok) out.detail = `state=${status.state}`;
        if (caps?.makeAndModel) out.model = caps.makeAndModel;
        return out;
      } catch (e) {
        const err = isAgentError(e) ? e : classifyLanError(e, 'escl health');
        return { ok: false, detail: `${err.code}` };
      }
    },

    async scan(req: ScanRequest): Promise<ScanResult> {
      const caps = await loadCapabilities(budget(req));

      // 事前確認。動いている最中に投げても 503 が返るだけなので、先に見て理由を残す。
      const status = await readStatus(budget(req));
      if (status.adfState === 'ScannerAdfDoorOpen') {
        throw agentError('cover_open', 'adfState=ScannerAdfDoorOpen');
      }
      if (status.adfState === 'ScannerAdfJam') throw agentError('adf_jam', 'adfState=ScannerAdfJam');
      if (!isReadyState(status.state)) throw agentError('scanner_busy', `state=${status.state}`);

      const region = clampRegionUnits(opt.region, {
        ...(caps.platen?.maxWidth === undefined ? {} : { maxWidth: caps.platen.maxWidth }),
        ...(caps.platen?.maxHeight === undefined ? {} : { maxHeight: caps.platen.maxHeight }),
      });

      const xml = buildScanSettingsXml({
        region,
        xResolution: req.dpi,
        yResolution: req.dpi,
        includeDocumentFormatExt: caps.supportsDocumentFormatExt,
        ...(opt.colorMode === undefined ? {} : { colorMode: opt.colorMode }),
        ...(opt.intent === undefined ? {} : { intent: opt.intent }),
        mustHonor: opt.mustHonor,
      });

      // 機器が領域を無視したときの切り出しに要る（px/mm の分母）。申告しない機器もある。
      const platenWidthMm =
        caps.platen?.maxWidth === undefined ? undefined : unitsToMm(caps.platen.maxWidth);

      const jobUrl = await createJob(req, xml);
      try {
        const page = await fetchFirstPage(req, jobUrl);
        return {
          data: page,
          mime: 'image/jpeg',
          ...(platenWidthMm === undefined ? {} : { platenWidthMm }),
          info: {
            backend: 'escl',
            dpi: req.dpi,
            requestedWidth: region.width,
            requestedHeight: region.height,
          },
        };
      } finally {
        // 解放は best-effort。失敗しても job は成功扱い。
        try {
          await request(jobUrl, { method: 'DELETE' }, Math.max(1, req.deadline.clamp(3000)));
        } catch (e) {
          logger.debug('escl_release_failed', { detail: isAgentError(e) ? e.code : 'unknown' });
        }
      }
    },
  };

  async function createJob(req: ScanRequest, xml: string): Promise<string> {
    for (let attempt = 0; attempt < ESCL_RETRY_ATTEMPTS; attempt++) {
      const res = await request(
        '/eSCL/ScanJobs',
        { method: 'POST', body: xml, headers: { 'Content-Type': 'text/xml' } },
        budget(req)
      );
      if (res.status === 201) return rewriteLocation(base, headerValue(res.headers, 'location'));
      if (res.status === 503 || res.status === 409) {
        if (req.deadline.remaining() <= ESCL_RETRY_PAUSE_MS) {
          throw agentError('scan_timeout', `ScanJobs ${res.status}, budget exhausted`);
        }
        await sleep(ESCL_RETRY_PAUSE_MS);
        continue;
      }
      if (res.status === 404) throw agentError('scanner_not_found', 'ScanJobs 404');
      throw agentError('scanner_unreachable', `ScanJobs http ${res.status}`);
    }
    throw agentError('scanner_busy', `ScanJobs 503 after ${ESCL_RETRY_ATTEMPTS} tries`);
  }

  async function fetchFirstPage(req: ScanRequest, jobUrl: string): Promise<Buffer> {
    const pages: Buffer[] = [];
    let attempts = 0;
    while (pages.length < MAX_PAGES) {
      if (attempts >= ESCL_RETRY_ATTEMPTS_LOAD) {
        throw agentError('scanner_busy', `escl 503 after ${ESCL_RETRY_ATTEMPTS_LOAD} tries`);
      }
      attempts++;
      const res = await request(`${jobUrl}/NextDocument`, {}, budget(req));
      if (res.status === 200) {
        if (res.body.length === 0) throw agentError('invalid_image', 'NextDocument returned 0 bytes');
        pages.push(res.body);
        continue;
      }
      if (res.status === 404 || res.status === 410) break;
      if (res.status === 503) {
        if (req.deadline.remaining() <= ESCL_RETRY_PAUSE_MS) {
          throw agentError('scan_timeout', 'NextDocument 503, budget exhausted');
        }
        await sleep(ESCL_RETRY_PAUSE_MS);
        continue;
      }
      throw agentError('scanner_unreachable', `NextDocument http ${res.status}`);
    }
    const first = pages[0];
    if (!first) throw agentError('invalid_image', 'scanner produced no page');
    if (pages.length > 1) {
      // 原稿台なのに複数枚返った。1枚目を使うが、痕跡は残す。
      logger.warn('escl_multiple_pages', { pages: pages.length });
    }
    return first;
  }
}

/** probe 用。バックエンドを組み立てずに能力だけ読む。 */
export async function fetchCapabilities(
  http: LanHttp,
  baseUrl: string,
  timeoutMs: number
): Promise<{ status: number; capabilities?: EsclCapabilities; raw: string }> {
  const res = await http({ url: `${baseUrl.replace(/\/+$/, '')}/eSCL/ScannerCapabilities`, timeoutMs });
  const raw = res.body.toString('utf8');
  if (res.status !== 200) return { status: res.status, raw };
  return { status: res.status, capabilities: parseCapabilities(raw), raw };
}
