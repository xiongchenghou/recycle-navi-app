/**
 * IPP のバイナリ符号化・復号（純関数・依存ゼロ）。RFC 8011。
 *
 * npm の `ipp` を使わない理由は3つ、重い順に:
 *   1. package.json の license が **"Proprietary"** — 商用システムに法務確認なしでは入れられない
 *   2. 最終公開 2022-06、型定義なし（この eslint 設定では any が書けない）
 *   3. 要る操作は **2つだけ**。その符号化は表駆動で150行、黄金バッファで固定できる
 *
 * 枠組み:
 *   version(2) operation-id(2) request-id(4) [group-tag <attrs>]* end-of-attributes(0x03) [data]
 * 属性:
 *   value-tag(1) name-length(2 BE) name value-length(2 BE) value
 *   **同じ属性の2つ目以降の値は name-length = 0** — 多値はこれで表す。
 */

export const IPP_TAG = {
  OPERATION_ATTRIBUTES: 0x01,
  JOB_ATTRIBUTES: 0x02,
  END_OF_ATTRIBUTES: 0x03,
  PRINTER_ATTRIBUTES: 0x04,
  UNSUPPORTED_ATTRIBUTES: 0x05,

  UNSUPPORTED_VALUE: 0x10,
  INTEGER: 0x21,
  BOOLEAN: 0x22,
  ENUM: 0x23,
  OCTET_STRING: 0x30,
  DATE_TIME: 0x31,
  RESOLUTION: 0x32,
  RANGE_OF_INTEGER: 0x33,
  BEGIN_COLLECTION: 0x34,
  END_COLLECTION: 0x37,
  TEXT_WITHOUT_LANGUAGE: 0x41,
  NAME_WITHOUT_LANGUAGE: 0x42,
  KEYWORD: 0x44,
  URI: 0x45,
  CHARSET: 0x47,
  NATURAL_LANGUAGE: 0x48,
  MIME_MEDIA_TYPE: 0x49,
  MEMBER_ATTR_NAME: 0x4a,
} as const;

export const IPP_OP = {
  PRINT_JOB: 0x0002,
  CREATE_JOB: 0x0005,
  SEND_DOCUMENT: 0x0006,
  CANCEL_JOB: 0x0008,
  GET_JOB_ATTRIBUTES: 0x0009,
  GET_PRINTER_ATTRIBUTES: 0x000b,
} as const;

export const IPP_STATUS = {
  SUCCESSFUL_OK: 0x0000,
  SUCCESSFUL_OK_IGNORED: 0x0001,
  SUCCESSFUL_OK_CONFLICTING: 0x0002,
  CLIENT_ERROR_BAD_REQUEST: 0x0400,
  CLIENT_ERROR_NOT_FOUND: 0x0406,
  DOCUMENT_FORMAT_NOT_SUPPORTED: 0x040a,
  SERVER_ERROR_INTERNAL: 0x0500,
  SERVER_ERROR_DEVICE_ERROR: 0x0504,
  SERVER_ERROR_TEMPORARY_ERROR: 0x0505,
  SERVER_ERROR_NOT_ACCEPTING_JOBS: 0x0506,
  SERVER_ERROR_BUSY: 0x0507,
  VERSION_NOT_SUPPORTED: 0x0503,
} as const;

const STATUS_NAMES: Record<number, string> = {
  0x0000: 'successful-ok',
  0x0001: 'successful-ok-ignored-or-substituted-attributes',
  0x0002: 'successful-ok-conflicting-attributes',
  0x0400: 'client-error-bad-request',
  0x0401: 'client-error-forbidden',
  0x0403: 'client-error-not-authorized',
  0x0406: 'client-error-not-found',
  0x0409: 'client-error-request-entity-too-large',
  0x040a: 'client-error-document-format-not-supported',
  0x0500: 'server-error-internal-error',
  0x0501: 'server-error-operation-not-supported',
  0x0503: 'server-error-version-not-supported',
  0x0504: 'server-error-device-error',
  0x0505: 'server-error-temporary-error',
  0x0506: 'server-error-not-accepting-jobs',
  0x0507: 'server-error-busy',
  0x0508: 'server-error-job-canceled',
};

export type IppVersion = [number, number];
export type IppValue = string | number | boolean;

export interface IppAttribute {
  tag: number;
  name: string;
  values: IppValue[];
}

export interface IppRequest {
  version: IppVersion;
  operationId: number;
  requestId: number;
  operationAttributes: IppAttribute[];
  jobAttributes?: IppAttribute[];
  data?: Buffer;
}

export interface IppGroup {
  tag: number;
  attributes: IppAttribute[];
}

export interface IppResponse {
  version: IppVersion;
  statusCode: number;
  requestId: number;
  groups: IppGroup[];
}

export class IppDecodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IppDecodeError';
  }
}

// ── 符号化 ─────────────────────────────────────────────────────────────────

function encodeValue(tag: number, value: IppValue): Buffer {
  switch (tag) {
    case IPP_TAG.INTEGER:
    case IPP_TAG.ENUM: {
      const b = Buffer.alloc(4);
      b.writeInt32BE(Number(value), 0);
      return b;
    }
    case IPP_TAG.BOOLEAN:
      return Buffer.from([value ? 1 : 0]);
    default:
      return Buffer.from(String(value), 'utf8');
  }
}

function encodeAttribute(attr: IppAttribute): Buffer {
  const parts: Buffer[] = [];
  attr.values.forEach((value, index) => {
    const nameBytes = index === 0 ? Buffer.from(attr.name, 'utf8') : Buffer.alloc(0);
    const valueBytes = encodeValue(attr.tag, value);
    const head = Buffer.alloc(5);
    head.writeUInt8(attr.tag, 0);
    head.writeUInt16BE(nameBytes.length, 1);
    head.writeUInt16BE(valueBytes.length, 3);
    // name-length / name / value-length / value の順。head の後半2バイトは
    // name の後に来るので、name が空でない場合は分割して並べ直す。
    parts.push(head.subarray(0, 3), nameBytes, head.subarray(3, 5), valueBytes);
  });
  return Buffer.concat(parts);
}

export function encodeRequest(req: IppRequest): Buffer {
  const header = Buffer.alloc(8);
  header.writeUInt8(req.version[0], 0);
  header.writeUInt8(req.version[1], 1);
  header.writeUInt16BE(req.operationId, 2);
  header.writeUInt32BE(req.requestId, 4);

  const parts: Buffer[] = [header, Buffer.from([IPP_TAG.OPERATION_ATTRIBUTES])];
  for (const a of req.operationAttributes) parts.push(encodeAttribute(a));
  if (req.jobAttributes && req.jobAttributes.length > 0) {
    parts.push(Buffer.from([IPP_TAG.JOB_ATTRIBUTES]));
    for (const a of req.jobAttributes) parts.push(encodeAttribute(a));
  }
  parts.push(Buffer.from([IPP_TAG.END_OF_ATTRIBUTES]));
  if (req.data && req.data.length > 0) parts.push(req.data);
  return Buffer.concat(parts);
}

/**
 * ⚠️ attributes-charset と attributes-natural-language は
 * **この順で先頭2つ**でなければならない。手書きエンコーダが
 * client-error-bad-request を食らう最大の原因がこれ。
 */
function preamble(printerUri: string): IppAttribute[] {
  return [
    { tag: IPP_TAG.CHARSET, name: 'attributes-charset', values: ['utf-8'] },
    { tag: IPP_TAG.NATURAL_LANGUAGE, name: 'attributes-natural-language', values: ['en'] },
    { tag: IPP_TAG.URI, name: 'printer-uri', values: [printerUri] },
  ];
}

export const DEFAULT_REQUESTED_ATTRIBUTES: readonly string[] = Object.freeze([
  'document-format-supported',
  'printer-state',
  'printer-state-reasons',
  'printer-is-accepting-jobs',
  'media-supported',
  'media-default',
  'print-color-mode-supported',
  'print-scaling-supported',
  'copies-supported',
  'media-source-supported',
  'sides-supported',
  'printer-make-and-model',
  'operations-supported',
  'ipp-versions-supported',
  'marker-names',
  'marker-levels',
]);

export function buildGetPrinterAttributes(o: {
  printerUri: string;
  requestId: number;
  version?: IppVersion;
  requestedAttributes?: readonly string[];
}): Buffer {
  return encodeRequest({
    version: o.version ?? [2, 0],
    operationId: IPP_OP.GET_PRINTER_ATTRIBUTES,
    requestId: o.requestId,
    operationAttributes: [
      ...preamble(o.printerUri),
      {
        tag: IPP_TAG.KEYWORD,
        name: 'requested-attributes',
        values: [...(o.requestedAttributes ?? DEFAULT_REQUESTED_ATTRIBUTES)],
      },
    ],
  });
}

/** Slip-only contract: require every media/size setting, never silently fit or change tray. */
export function buildSlipJob(o: {
  printerUri: string; requestId: number; jobName: string; mediaSource: string;
  version: IppVersion; createJob: boolean; data?: Buffer;
}): Buffer {
  const a = (tag: number, name: string, value: IppValue): IppAttribute => ({ tag, name, values: [value] });
  return encodeRequest({
    version: o.version, operationId: o.createJob ? IPP_OP.CREATE_JOB : IPP_OP.PRINT_JOB,
    requestId: o.requestId,
    operationAttributes: [
      ...preamble(o.printerUri), a(IPP_TAG.BOOLEAN, 'ipp-attribute-fidelity', true),
      a(IPP_TAG.NAME_WITHOUT_LANGUAGE, 'job-name', o.jobName),
      ...(o.createJob ? [] : [a(IPP_TAG.MIME_MEDIA_TYPE, 'document-format', 'image/jpeg')]),
    ],
    jobAttributes: [
      a(IPP_TAG.INTEGER, 'copies', 1), a(IPP_TAG.KEYWORD, 'sides', 'one-sided'),
      a(IPP_TAG.KEYWORD, 'print-scaling', 'none'), a(IPP_TAG.ENUM, 'orientation-requested', 3),
      a(IPP_TAG.BEGIN_COLLECTION, 'media-col', ''),
      a(IPP_TAG.MEMBER_ATTR_NAME, '', 'media-size'), a(IPP_TAG.BEGIN_COLLECTION, '', ''),
      a(IPP_TAG.MEMBER_ATTR_NAME, '', 'x-dimension'), a(IPP_TAG.INTEGER, '', 21000),
      a(IPP_TAG.MEMBER_ATTR_NAME, '', 'y-dimension'), a(IPP_TAG.INTEGER, '', 29700),
      a(IPP_TAG.END_COLLECTION, '', ''),
      a(IPP_TAG.MEMBER_ATTR_NAME, '', 'media-source'), a(IPP_TAG.KEYWORD, '', o.mediaSource),
      // Original slip content reaches 1.6mm/0.8mm from the edge. Epson declares
      // zero-margin A4 in cassette 1; require it instead of clipping or fitting.
      a(IPP_TAG.MEMBER_ATTR_NAME, '', 'media-top-margin'), a(IPP_TAG.INTEGER, '', 0),
      a(IPP_TAG.MEMBER_ATTR_NAME, '', 'media-bottom-margin'), a(IPP_TAG.INTEGER, '', 0),
      a(IPP_TAG.MEMBER_ATTR_NAME, '', 'media-left-margin'), a(IPP_TAG.INTEGER, '', 0),
      a(IPP_TAG.MEMBER_ATTR_NAME, '', 'media-right-margin'), a(IPP_TAG.INTEGER, '', 0),
      a(IPP_TAG.END_COLLECTION, '', ''),
    ],
    ...(o.data === undefined ? {} : { data: o.data }),
  });
}

export function buildSlipDocument(o: {
  printerUri: string; requestId: number; jobId: number; version: IppVersion;
  lastDocument: boolean; data: Buffer;
}): Buffer {
  return encodeRequest({
    version: o.version, operationId: IPP_OP.SEND_DOCUMENT, requestId: o.requestId,
    operationAttributes: [...preamble(o.printerUri),
      { tag: IPP_TAG.INTEGER, name: 'job-id', values: [o.jobId] },
      { tag: IPP_TAG.MIME_MEDIA_TYPE, name: 'document-format', values: ['image/jpeg'] },
      { tag: IPP_TAG.BOOLEAN, name: 'last-document', values: [o.lastDocument] }],
    data: o.data,
  });
}

export function buildSlipCancel(o: { printerUri: string; requestId: number; jobId: number; version: IppVersion }): Buffer {
  return encodeRequest({
    version: o.version, operationId: IPP_OP.CANCEL_JOB, requestId: o.requestId,
    operationAttributes: [...preamble(o.printerUri), { tag: IPP_TAG.INTEGER, name: 'job-id', values: [o.jobId] }],
  });
}

export function buildSlipJobStatus(o: { printerUri: string; requestId: number; jobId: number; version: IppVersion }): Buffer {
  return encodeRequest({
    version: o.version, operationId: IPP_OP.GET_JOB_ATTRIBUTES, requestId: o.requestId,
    operationAttributes: [...preamble(o.printerUri),
      { tag: IPP_TAG.INTEGER, name: 'job-id', values: [o.jobId] },
      { tag: IPP_TAG.KEYWORD, name: 'requested-attributes', values: ['job-state', 'job-state-reasons'] }],
  });
}

export function buildPrintJob(o: {
  printerUri: string;
  requestId: number;
  jobName: string;
  documentFormat: string;
  data: Buffer;
  version?: IppVersion;
  requestingUserName?: string;
  copies?: number;
  media?: string;
  sides?: string;
  printColorMode?: string;
  /** print-scaling-supported に含まれていたときだけ渡す。 */
  printScaling?: string;
}): Buffer {
  const jobAttributes: IppAttribute[] = [
    { tag: IPP_TAG.INTEGER, name: 'copies', values: [o.copies ?? 1] },
    { tag: IPP_TAG.KEYWORD, name: 'media', values: [o.media ?? 'iso_a4_210x297mm'] },
    { tag: IPP_TAG.KEYWORD, name: 'sides', values: [o.sides ?? 'one-sided'] },
  ];
  if (o.printColorMode) {
    jobAttributes.push({ tag: IPP_TAG.KEYWORD, name: 'print-color-mode', values: [o.printColorMode] });
  }
  if (o.printScaling) {
    jobAttributes.push({ tag: IPP_TAG.KEYWORD, name: 'print-scaling', values: [o.printScaling] });
  }

  return encodeRequest({
    version: o.version ?? [2, 0],
    operationId: IPP_OP.PRINT_JOB,
    requestId: o.requestId,
    operationAttributes: [
      ...preamble(o.printerUri),
      {
        tag: IPP_TAG.NAME_WITHOUT_LANGUAGE,
        name: 'requesting-user-name',
        values: [o.requestingUserName ?? 'recycle-navi-scanner'],
      },
      { tag: IPP_TAG.NAME_WITHOUT_LANGUAGE, name: 'job-name', values: [o.jobName] },
      { tag: IPP_TAG.MIME_MEDIA_TYPE, name: 'document-format', values: [o.documentFormat] },
    ],
    jobAttributes,
    data: o.data,
  });
}

// ── 復号 ───────────────────────────────────────────────────────────────────

function need(buf: Buffer, offset: number, bytes: number, what: string): void {
  if (offset + bytes > buf.length) {
    throw new IppDecodeError(`truncated ipp response: need ${bytes} bytes for ${what} at ${offset}`);
  }
}

function decodeValue(tag: number, raw: Buffer): IppValue {
  switch (tag) {
    case IPP_TAG.INTEGER:
    case IPP_TAG.ENUM:
      return raw.length >= 4 ? raw.readInt32BE(0) : 0;
    case IPP_TAG.BOOLEAN:
      return raw.length >= 1 && raw.readUInt8(0) === 1;
    case IPP_TAG.RESOLUTION: {
      if (raw.length < 9) return raw.toString('hex');
      const x = raw.readInt32BE(0);
      const y = raw.readInt32BE(4);
      const units = raw.readUInt8(8);
      return `${x}x${y}${units === 3 ? 'dpi' : units === 4 ? 'dpcm' : `u${units}`}`;
    }
    case IPP_TAG.RANGE_OF_INTEGER:
      return raw.length >= 8 ? `${raw.readInt32BE(0)}-${raw.readInt32BE(4)}` : raw.toString('hex');
    case IPP_TAG.BEGIN_COLLECTION:
    case IPP_TAG.END_COLLECTION:
      return '';
    default:
      // 未知のタグも文字列として抱えて先へ進む。落とすより、そのまま printError に載せたい。
      return raw.toString('utf8');
  }
}

export function decodeResponse(buf: Buffer): IppResponse {
  need(buf, 0, 8, 'header');
  const version: IppVersion = [buf.readUInt8(0), buf.readUInt8(1)];
  const statusCode = buf.readUInt16BE(2);
  const requestId = buf.readUInt32BE(4);

  const groups: IppGroup[] = [];
  let current: IppGroup | undefined;
  let last: IppAttribute | undefined;
  let i = 8;

  while (i < buf.length) {
    const tag = buf.readUInt8(i);
    i++;
    if (tag === IPP_TAG.END_OF_ATTRIBUTES) break;

    if (tag <= 0x0f) {
      // delimiter (group) tag
      current = { tag, attributes: [] };
      groups.push(current);
      last = undefined;
      continue;
    }

    need(buf, i, 2, 'name-length');
    const nameLength = buf.readUInt16BE(i);
    i += 2;
    need(buf, i, nameLength, 'name');
    const name = buf.subarray(i, i + nameLength).toString('utf8');
    i += nameLength;

    need(buf, i, 2, 'value-length');
    const valueLength = buf.readUInt16BE(i);
    i += 2;
    need(buf, i, valueLength, 'value');
    const raw = buf.subarray(i, i + valueLength);
    i += valueLength;

    const value = decodeValue(tag, raw);
    if (nameLength === 0 && last) {
      last.values.push(value);
      continue;
    }
    const attr: IppAttribute = { tag, name, values: [value] };
    if (!current) {
      current = { tag: IPP_TAG.OPERATION_ATTRIBUTES, attributes: [] };
      groups.push(current);
    }
    current.attributes.push(attr);
    last = attr;
  }

  return { version, statusCode, requestId, groups };
}

export function findValues(res: IppResponse, name: string): IppValue[] {
  for (const g of res.groups) {
    for (const a of g.attributes) {
      if (a.name === name) return a.values;
    }
  }
  return [];
}

export function isSuccess(statusCode: number): boolean {
  return statusCode < 0x0100;
}

export function statusName(code: number): string {
  const known = STATUS_NAMES[code];
  const hex = `0x${code.toString(16).padStart(4, '0')}`;
  return known ? `${known} (${hex})` : `ipp-status ${hex}`;
}

/** `printer-state`（RFC 8011）。5 = stopped は「いま紙は出ない」の宣言。 */
export const PRINTER_STATE = { IDLE: 3, PROCESSING: 4, STOPPED: 5 } as const;

export interface PrinterReadiness {
  ready: boolean;
  /** 断る理由。人が読む短い一文（PII を含まない）。 */
  reason?: string;
}

/**
 * 送る前に複合機へ「いま出せるか」を聞く。
 *
 * <p><b>推測しない。</b> 見るのは複合機自身の申告 3 つだけ:
 * ①{@code printer-is-accepting-jobs=false}（受け付けない）
 * ②{@code printer-state=5}（停止中）
 * ③{@code printer-state-reasons} の <b>{@code -error} 接尾辞</b>
 *    （RFC 8011 で「印刷を妨げている」と定義された重さ。
 *    {@code -warning} / {@code -report} は妨げないので見ない）。
 *
 * <p>⚠️ <b>これは「紙が出た」を保証しない。</b> Print-Job の成功は
 * <b>受け付けた</b>という意味しかなく、受け付けた後の紙詰まり・紙切れは
 * ここでは分からない（ジョブの状態を追うのは複合機が現場に入ってから）。
 * この門が塞ぐのは「送る前から出ないと分かっていたのに送った」だけ。</p>
 *
 * <p>⚠️ 属性が 1 つも返らない機種では <b>通す</b>。ここは印刷の門であって
 * 走査の門ではない —— 通して駄目なら「印刷できませんでした」と人に見える形で
 * 失敗するだけで、黙って別人の記録が生まれる類の事故は起きない。</p>
 */
export function readPrinterReadiness(res: IppResponse): PrinterReadiness {
  const accepting = findValues(res, 'printer-is-accepting-jobs');
  if (accepting.length > 0 && accepting[0] === false) {
    return { ready: false, reason: '複合機が印刷の依頼を受け付けない状態です' };
  }

  const state = findValues(res, 'printer-state');
  if (state.length > 0 && state[0] === PRINTER_STATE.STOPPED) {
    return { ready: false, reason: '複合機が停止しています' };
  }

  const blocking = findValues(res, 'printer-state-reasons')
    .map(String)
    .filter((r) => r.endsWith('-error'));
  if (blocking.length > 0) {
    return { ready: false, reason: `複合機が印刷できない状態です（${blocking.join(', ')}）` };
  }

  return { ready: true };
}
