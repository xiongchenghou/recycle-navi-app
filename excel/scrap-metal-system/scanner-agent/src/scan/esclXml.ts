import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { agentError } from '../jobs/errors';
import type { RegionUnits } from './region';

/**
 * eSCL(AirScan) の XML を組み立て・読み取る**純関数**。ネットワークには触らない。
 *
 * 要素名と順序は sane-airscan (`airscan-escl.c`) に合わせている。
 * 参考実装は stapelberg/airscan と2つあり、食い違う箇所は sane-airscan を採る
 * （実機での検証範囲が広いため）。食い違いは2点:
 *   - `pwg:MustHonor`   … stapelberg は出す / sane-airscan は出さない → 既定は出さない
 *   - Status の State の前綴 … pwg: と scan: の両方が実在する → **読む側は両方受ける**
 */

// ── 組み立て ───────────────────────────────────────────────────────────────

export interface ScanSettingsOptions {
  region: RegionUnits;
  xResolution: number;
  yResolution: number;
  /** ScannerCapabilities が scan:DocumentFormatExt を申告したときだけ true。 */
  includeDocumentFormatExt: boolean;
  colorMode?: string;
  documentFormat?: string;
  inputSource?: 'Platen' | 'Feeder';
  /** 既定は出さない。機器側の自動トリミング/下地飛ばしが領域指定と喧嘩することがある。 */
  intent?: string;
  mustHonor?: boolean;
}

const NS =
  'xmlns:pwg="http://www.pwg.org/schemas/2010/12/sm" xmlns:scan="http://schemas.hp.com/imaging/escl/2011/05/03"';

export function buildScanSettingsXml(o: ScanSettingsOptions): string {
  const colorMode = o.colorMode ?? 'RGB24';
  const documentFormat = o.documentFormat ?? 'image/jpeg';
  const inputSource = o.inputSource ?? 'Platen';
  const regionsOpen = o.mustHonor ? '<pwg:ScanRegions pwg:MustHonor="true">' : '<pwg:ScanRegions>';

  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<scan:ScanSettings ${NS}>`,
    '  <pwg:Version>2.0</pwg:Version>',
  ];
  // Intent は eSCL スキーマ上 Version の直後。既定では丸ごと出さない。
  if (o.intent) lines.push(`  <scan:Intent>${esc(o.intent)}</scan:Intent>`);
  lines.push(
    `  ${regionsOpen}`,
    '    <pwg:ScanRegion>',
    // ⚠️ escl: は宣言されない前綴。sane-airscan がこの文字列をそのまま出す。
    //    「XML として正しくない」ように見えるが、機器は不透明なトークンとして扱う。直さないこと。
    '      <pwg:ContentRegionUnits>escl:ThreeHundredthsOfInches</pwg:ContentRegionUnits>',
    `      <pwg:XOffset>${int(o.region.xOffset)}</pwg:XOffset>`,
    `      <pwg:YOffset>${int(o.region.yOffset)}</pwg:YOffset>`,
    `      <pwg:Width>${int(o.region.width)}</pwg:Width>`,
    `      <pwg:Height>${int(o.region.height)}</pwg:Height>`,
    '    </pwg:ScanRegion>',
    '  </pwg:ScanRegions>',
    `  <pwg:InputSource>${esc(inputSource)}</pwg:InputSource>`,
    `  <scan:ColorMode>${esc(colorMode)}</scan:ColorMode>`,
    `  <pwg:DocumentFormat>${esc(documentFormat)}</pwg:DocumentFormat>`
  );
  if (o.includeDocumentFormatExt) {
    lines.push(`  <scan:DocumentFormatExt>${esc(documentFormat)}</scan:DocumentFormatExt>`);
  }
  lines.push(
    `  <scan:XResolution>${int(o.xResolution)}</scan:XResolution>`,
    `  <scan:YResolution>${int(o.yResolution)}</scan:YResolution>`,
    '</scan:ScanSettings>',
    ''
  );
  // scan:Duplex は Feeder 専用。Platen では出さない。
  return lines.join('\n');
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function int(n: number): string {
  return String(Math.round(n));
}

// ── 読み取り ───────────────────────────────────────────────────────────────

export interface PlatenCapabilities {
  minWidth?: number;
  minHeight?: number;
  maxWidth?: number;
  maxHeight?: number;
  maxOpticalXResolution?: number;
  maxOpticalYResolution?: number;
  colorModes: string[];
  documentFormats: string[];
  documentFormatsExt: string[];
  discreteResolutions: Array<{ x: number; y: number }>;
  intents: string[];
}

export interface EsclCapabilities {
  makeAndModel?: string;
  manufacturer?: string;
  serialNumber?: string;
  version?: string;
  hasAdf: boolean;
  supportsDocumentFormatExt: boolean;
  platen?: PlatenCapabilities;
}

export type EsclState = 'Idle' | 'Processing' | 'Testing' | 'Stopped' | 'Down' | 'Unknown';

export interface EsclStatus {
  state: EsclState;
  adfState?: string;
  version?: string;
}

const KNOWN_STATES: readonly EsclState[] = ['Idle', 'Processing', 'Testing', 'Stopped', 'Down'];

/** 前綴を落として読む（機器ごとに pwg:/scan:/前綴なし が混在するため）。 */
const parser = new XMLParser({
  ignoreAttributes: true,
  removeNSPrefix: true,
  parseTagValue: false,
  trimValues: true,
});

type Node = Record<string, unknown>;

function parseXml(xml: string, what: string): Node {
  // XMLParser は既定で寛容 — 閉じていないタグでも黙って部分木を返す。
  // 「壊れた応答」と「空の応答」が見分けられなくなるので、先に妥当性を取る。
  const valid = XMLValidator.validate(xml);
  if (valid !== true) {
    throw agentError('protocol_error', `${what} xml invalid: ${valid.err.code} line ${valid.err.line}`);
  }
  let doc: unknown;
  try {
    doc = parser.parse(xml);
  } catch (e) {
    throw agentError('protocol_error', `${what} xml parse failed: ${e instanceof Error ? e.name : 'error'}`);
  }
  if (typeof doc !== 'object' || doc === null) {
    throw agentError('protocol_error', `${what} xml is not an element`);
  }
  return doc as Node;
}

function obj(v: unknown): Node | undefined {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Node) : undefined;
}

function arr(v: unknown): unknown[] {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

function str(v: unknown): string | undefined {
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return String(v);
  return undefined;
}

function strings(v: unknown): string[] {
  return arr(v)
    .map(str)
    .filter((s): s is string => s !== undefined);
}

function int0(v: unknown): number | undefined {
  const s = str(v);
  if (s === undefined) return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

/** undefined のキーを載せないための小道具（exactOptionalPropertyTypes 対策）。 */
function put<T extends object>(target: T, key: string, value: unknown): void {
  if (value !== undefined) (target as Record<string, unknown>)[key] = value;
}

export function parseCapabilities(xml: string): EsclCapabilities {
  const doc = parseXml(xml, 'ScannerCapabilities');
  const root = obj(doc.ScannerCapabilities);
  if (!root) {
    throw agentError('protocol_error', 'ScannerCapabilities element not found');
  }

  const platenNode = obj(obj(root.Platen)?.PlatenInputCaps);
  let platen: PlatenCapabilities | undefined;
  if (platenNode) {
    const profile = obj(arr(obj(platenNode.SettingProfiles)?.SettingProfile)[0]);
    const formats = obj(profile?.DocumentFormats);
    const discrete = arr(obj(obj(profile?.SupportedResolutions)?.DiscreteResolutions)?.DiscreteResolution);

    platen = {
      colorModes: strings(obj(profile?.ColorModes)?.ColorMode),
      documentFormats: strings(formats?.DocumentFormat),
      documentFormatsExt: strings(formats?.DocumentFormatExt),
      discreteResolutions: discrete
        .map((d) => {
          const n = obj(d);
          return { x: int0(n?.XResolution), y: int0(n?.YResolution) };
        })
        .filter((r): r is { x: number; y: number } => r.x !== undefined && r.y !== undefined),
      intents: strings(obj(platenNode.SupportedIntents)?.Intent),
    };
    put(platen, 'minWidth', int0(platenNode.MinWidth));
    put(platen, 'minHeight', int0(platenNode.MinHeight));
    put(platen, 'maxWidth', int0(platenNode.MaxWidth));
    put(platen, 'maxHeight', int0(platenNode.MaxHeight));
    put(platen, 'maxOpticalXResolution', int0(platenNode.MaxOpticalXResolution));
    put(platen, 'maxOpticalYResolution', int0(platenNode.MaxOpticalYResolution));
  }

  const caps: EsclCapabilities = {
    hasAdf: root.Adf !== undefined,
    supportsDocumentFormatExt: (platen?.documentFormatsExt.length ?? 0) > 0,
  };
  put(caps, 'makeAndModel', str(root.MakeAndModel));
  put(caps, 'manufacturer', str(root.Manufacturer));
  put(caps, 'serialNumber', str(root.SerialNumber));
  put(caps, 'version', str(root.Version));
  put(caps, 'platen', platen);
  return caps;
}

export function parseStatus(xml: string): EsclStatus {
  const doc = parseXml(xml, 'ScannerStatus');
  const root = obj(doc.ScannerStatus);
  if (!root) {
    throw agentError('protocol_error', 'ScannerStatus element not found');
  }
  const raw = str(root.State);
  const state: EsclState = KNOWN_STATES.find((s) => s === raw) ?? 'Unknown';
  const status: EsclStatus = { state };
  put(status, 'adfState', str(root.AdfState));
  put(status, 'version', str(root.Version));
  return status;
}

export function isReadyState(state: EsclState): boolean {
  return state === 'Idle';
}
