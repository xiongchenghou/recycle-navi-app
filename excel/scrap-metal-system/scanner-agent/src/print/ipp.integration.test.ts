import { readFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDeadline } from '../jobs/deadline';
import type { Logger } from '../log';
import { lanHttp, type LanHttp } from '../net/lanHttp';
import { createIppPrinter, IPP_BUSY_RETRY_DELAY_MS, ippUrlToHttp } from './ipp';
import { decodeResponse, findValues, IPP_TAG } from './ippCodec';
import type { PrinterBackend, PrintRequest } from './PrinterBackend';

const nullLogger: Logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  prune: () => {},
};

/** 実 JPEG に近い最小構造（pdf-lib の embedJpg が読める形）。 */
const JPEG = (() => {
  const sof = Buffer.alloc(19);
  sof.writeUInt8(0xff, 0);
  sof.writeUInt8(0xc0, 1);
  sof.writeUInt16BE(17, 2);
  sof.writeUInt8(8, 4);
  sof.writeUInt16BE(827, 5);
  sof.writeUInt16BE(1181, 7);
  sof.writeUInt8(3, 9);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), sof, Buffer.from([0xff, 0xd9])]);
})();

const A = (s: string) => Buffer.from(s, 'ascii');
const H = (s: string) => Buffer.from(s.replace(/\s+/g, ''), 'hex');

/** 応答の組み立て（要求側のエンコーダとは独立に手で書く）。 */
function ippResponse(statusCode: number, keywords: Record<string, string[]>): Buffer {
  const parts: Buffer[] = [
    H('0200'),
    (() => {
      const b = Buffer.alloc(2);
      b.writeUInt16BE(statusCode, 0);
      return b;
    })(),
    H('00000001'),
    Buffer.from([IPP_TAG.PRINTER_ATTRIBUTES]),
  ];
  for (const [name, values] of Object.entries(keywords)) {
    values.forEach((value, i) => {
      const nameBytes = i === 0 ? A(name) : Buffer.alloc(0);
      const valueBytes = A(value);
      const nl = Buffer.alloc(2);
      nl.writeUInt16BE(nameBytes.length, 0);
      const vl = Buffer.alloc(2);
      vl.writeUInt16BE(valueBytes.length, 0);
      parts.push(Buffer.from([IPP_TAG.KEYWORD]), nl, nameBytes, vl, valueBytes);
    });
  }
  parts.push(Buffer.from([IPP_TAG.END_OF_ATTRIBUTES]));
  return Buffer.concat(parts);
}

let server: http.Server;
let printerUrl: string;
let received: Buffer[];
let respond: (
  body: Buffer,
  index: number
) => { status: number; body: Buffer; headers?: Record<string, string> };

beforeEach(async () => {
  received = [];
  slept = [];
  respond = () => ({
    status: 200,
    body: ippResponse(0x0000, { 'document-format-supported': ['image/jpeg', 'application/pdf'] }),
  });
  server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      received.push(body);
      const out = respond(body, received.length - 1);
      res.writeHead(out.status, { 'content-type': 'application/ipp', ...(out.headers ?? {}) });
      res.end(out.body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  printerUrl = `ipp://127.0.0.1:${(server.address() as AddressInfo).port}/ipp/print`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

let slept: number[] = [];

function printer(fallback?: PrinterBackend, http: LanHttp = lanHttp, colorMode = 'monochrome') {
  return createIppPrinter({
    options: { printerUrl, colorMode, requestTimeoutMs: 3000 },
    http,
    logger: nullLogger,
    sleep: async (ms) => {
      slept.push(ms);
    },
    ...(fallback ? { fallback } : {}),
  });
}

function request(): PrintRequest {
  return {
    jobId: 9,
    side: 'FRONT',
    data: JPEG,
    mime: 'image/jpeg',
    imagePath: '/tmp/scan-9.jpg',
    deadline: createDeadline(25_000, Date.now),
  };
}

/** end-of-attributes(0x03) の後ろが文書本体。 */
function documentOf(buf: Buffer): Buffer {
  const at = buf.indexOf(Buffer.from([IPP_TAG.END_OF_ATTRIBUTES]), 8);
  return buf.subarray(at + 1);
}

describe('ippUrlToHttp', () => {
  it('maps ipp:// to http:// keeping the port and path', () => {
    expect(ippUrlToHttp('ipp://192.168.1.50:631/ipp/print')).toBe('http://192.168.1.50:631/ipp/print');
  });

  it('defaults the ipp port to 631', () => {
    expect(ippUrlToHttp('ipp://192.168.1.50/ipp/print')).toBe('http://192.168.1.50:631/ipp/print');
  });

  it('keeps the advertised IPP port when upgrading to IPPS', () => {
    expect(ippUrlToHttp('ipp://192.168.1.50:631/ipp/print', true)).toBe('https://192.168.1.50:631/ipp/print');
  });

  it('defaults an ipps:// URI to port 631 (RFC 7472)', () => {
    expect(ippUrlToHttp('ipps://192.168.1.50/ipp/print')).toBe('https://192.168.1.50:631/ipp/print');
  });

  it('preserves an explicitly configured secure port and query', () => {
    expect(ippUrlToHttp('ipps://printer.local:443/ipp/print?queue=test')).toBe(
      'https://printer.local:443/ipp/print?queue=test'
    );
    expect(ippUrlToHttp('ipp://printer.local:8631/ipp/print', true)).toBe(
      'https://printer.local:8631/ipp/print'
    );
  });

  it('uses the default IPP port when upgrading a URI without a port', () => {
    expect(ippUrlToHttp('ipp://printer.local/ipp/print', true)).toBe(
      'https://printer.local:631/ipp/print'
    );
  });
});

describe('ipp printer — format selection', () => {
  it('checks the remote paper-copy colour without sending a print job', async () => {
    respond = () => ({
      status: 200,
      body: ippResponse(0x0000, { 'print-color-mode-supported': ['monochrome'] }),
    });
    expect(await printer().validateConfiguration?.()).toEqual({ ok: true });
    expect(received).toHaveLength(1);
  });

  it('rejects color when the IPP device advertises monochrome only', async () => {
    respond = () => ({
      status: 200,
      body: ippResponse(0x0000, { 'print-color-mode-supported': ['monochrome'] }),
    });
    expect(await printer(undefined, lanHttp, 'color').validateConfiguration?.()).toMatchObject({
      ok: false,
      code: 'PRINT_COLOR_UNSUPPORTED',
    });
  });

  it('sends the JPEG unchanged when image/jpeg is supported', async () => {
    const out = await printer().print(request());
    expect(out).toEqual({ printed: true });
    expect(received).toHaveLength(2); // Get-Printer-Attributes, Print-Job
    const job = received[1] as Buffer;
    expect(job.toString('ascii')).toContain('image/jpeg');
    expect(documentOf(job).equals(JPEG)).toBe(true);
  });

  it('wraps to PDF when only application/pdf is supported', async () => {
    respond = (_b, i) =>
      i === 0
        ? { status: 200, body: ippResponse(0x0000, { 'document-format-supported': ['application/pdf'] }) }
        : { status: 200, body: ippResponse(0x0000, {}) };
    const out = await printer().print(request());
    expect(out.printed).toBe(true);
    const job = received[1] as Buffer;
    expect(job.toString('ascii')).toContain('application/pdf');
    expect(documentOf(job).subarray(0, 5).toString('ascii')).toBe('%PDF-');
  });

  it('falls through to the Windows backend when neither format is offered', async () => {
    respond = () => ({
      status: 200,
      body: ippResponse(0x0000, { 'document-format-supported': ['image/urf', 'image/pwg-raster'] }),
    });
    let called = 0;
    const fallback: PrinterBackend = {
      name: 'windows',
      print: async () => {
        called++;
        return { printed: true };
      },
    };
    const out = await printer(fallback).print(request());
    expect(called).toBe(1);
    expect(out).toEqual({ printed: true });
    expect(received).toHaveLength(1); // Print-Job は送らない
  });

  it('reports the situation when there is no fallback either', async () => {
    respond = () => ({
      status: 200,
      body: ippResponse(0x0000, { 'document-format-supported': ['image/urf'] }),
    });
    const out = await printer().print(request());
    expect(out.printed).toBe(false);
    expect(out.printError).toContain('image/urf');
  });

  it('sets print-color-mode from the configuration', async () => {
    await printer().print(request());
    expect((received[1] as Buffer).toString('ascii')).toContain('monochrome');
  });

  it('names the job without the customer, only the job id and side', async () => {
    await printer().print(request());
    const ascii = (received[1] as Buffer).toString('ascii');
    expect(ascii).toContain('license-9-FRONT');
  });
});

describe('ipp printer — 送る前に「いま出せるか」を聞く', () => {
  it('印刷を妨げている理由を申告している複合機へは Print-Job を送らない', async () => {
    respond = () => ({
      status: 200,
      body: ippResponse(0x0000, {
        'document-format-supported': ['image/jpeg'],
        'printer-state-reasons': ['media-jam-error'],
      }),
    });
    const out = await printer().print(request());
    expect(out.printed).toBe(false);
    expect(out.printError).toContain('media-jam-error');
    // ⚠️ ここが要点 —— 属性を1往復しただけで止まっていること。
    expect(received).toHaveLength(1);
  });

  it('出せないと申告していても Windows へは落とさない（機械の状態は経路を変えても治らない）', async () => {
    respond = () => ({
      status: 200,
      body: ippResponse(0x0000, {
        'document-format-supported': ['image/jpeg'],
        'printer-state-reasons': ['media-empty-error'],
      }),
    });
    let called = 0;
    const fallback: PrinterBackend = {
      name: 'windows',
      print: async () => {
        called++;
        return { printed: true };
      },
    };
    const out = await printer(fallback).print(request());
    expect(called).toBe(0);
    expect(out.printed).toBe(false);
  });

  it('妨げていない理由（-warning）なら通常どおり送る', async () => {
    respond = (_b, i) =>
      i === 0
        ? {
            status: 200,
            body: ippResponse(0x0000, {
              'document-format-supported': ['image/jpeg'],
              'printer-state-reasons': ['media-low-warning'],
            }),
          }
        : { status: 200, body: ippResponse(0x0000, {}) };
    const out = await printer().print(request());
    expect(out).toEqual({ printed: true });
    expect(received).toHaveLength(2);
  });
});

describe('ipp printer — status handling', () => {
  it('demotes the format once on document-format-not-supported (0x040A)', async () => {
    respond = (_b, i) => {
      if (i === 0) {
        return {
          status: 200,
          body: ippResponse(0x0000, { 'document-format-supported': ['image/jpeg', 'application/pdf'] }),
        };
      }
      if (i === 1) return { status: 200, body: ippResponse(0x040a, {}) };
      return { status: 200, body: ippResponse(0x0000, {}) };
    };
    const out = await printer().print(request());
    expect(out.printed).toBe(true);
    expect(received).toHaveLength(3);
    expect((received[1] as Buffer).toString('ascii')).toContain('image/jpeg');
    expect((received[2] as Buffer).toString('ascii')).toContain('application/pdf');
  });

  it('retries the whole request as IPP/1.1 on version-not-supported (0x0503)', async () => {
    respond = (_b, i) =>
      i === 0
        ? { status: 200, body: ippResponse(0x0503, {}) }
        : {
            status: 200,
            body: ippResponse(0x0000, { 'document-format-supported': ['image/jpeg'] }),
          };
    const out = await printer().print(request());
    expect(out.printed).toBe(true);
    expect((received[0] as Buffer).subarray(0, 2).equals(H('0200'))).toBe(true);
    expect((received[1] as Buffer).subarray(0, 2).equals(H('0101'))).toBe(true);
  });

  it('retries once on server-error-busy (0x0507)', async () => {
    respond = (_b, i) => {
      if (i === 0) {
        return { status: 200, body: ippResponse(0x0000, { 'document-format-supported': ['image/jpeg'] }) };
      }
      if (i === 1) return { status: 200, body: ippResponse(0x0507, {}) };
      return { status: 200, body: ippResponse(0x0000, {}) };
    };
    const out = await printer().print(request());
    expect(out.printed).toBe(true);
    expect(received).toHaveLength(3);
  });

  // 間を置かずに投げ直しても、プリンタはまだ同じ仕事で塞がっている。
  it('waits before retrying a busy printer instead of hammering it', async () => {
    respond = (_b, i) => {
      if (i === 0) {
        return { status: 200, body: ippResponse(0x0000, { 'document-format-supported': ['image/jpeg'] }) };
      }
      if (i === 1) return { status: 200, body: ippResponse(0x0507, {}) };
      return { status: 200, body: ippResponse(0x0000, {}) };
    };
    await printer().print(request());
    expect(slept).toEqual([IPP_BUSY_RETRY_DELAY_MS]);
  });

  it('clamps that wait to the remaining print budget', async () => {
    respond = (_b, i) => {
      if (i === 0) {
        return { status: 200, body: ippResponse(0x0000, { 'document-format-supported': ['image/jpeg'] }) };
      }
      if (i === 1) return { status: 200, body: ippResponse(0x0505, {}) };
      return { status: 200, body: ippResponse(0x0000, {}) };
    };
    const tight = { ...request(), deadline: createDeadline(700, Date.now) };
    await printer().print(tight);
    expect(slept[0]).toBeLessThanOrEqual(700);
  });

  // ⚠️ 名前に注意: これは **「0x0506 では別形式を試さない」** を固定するだけで、
  //    「判断が数値で行われている」ことは示さない（修正前の substring 版でも通る）。
  //    数値であることの守衛は下の `ipp demotion is decided numerically` にある。
  it('does not try another format after a non-format failure (0x0506)', async () => {
    respond = (_b, i) =>
      i === 0
        ? {
            status: 200,
            body: ippResponse(0x0000, { 'document-format-supported': ['image/jpeg', 'application/pdf'] }),
          }
        : { status: 200, body: ippResponse(0x0506, {}) };
    const out = await printer().print(request());
    expect(out.printed).toBe(false);
    // Get-Printer-Attributes + Print-Job(jpeg) だけ。PDF は試さない
    expect(received).toHaveLength(2);
  });

  it('gives up without retrying on not-accepting-jobs (0x0506)', async () => {
    respond = (_b, i) =>
      i === 0
        ? { status: 200, body: ippResponse(0x0000, { 'document-format-supported': ['image/jpeg'] }) }
        : { status: 200, body: ippResponse(0x0506, {}) };
    const out = await printer().print(request());
    expect(out.printed).toBe(false);
    expect(out.printError).toContain('not-accepting-jobs');
    expect(received).toHaveLength(2);
  });

  it('carries an unknown status code through into printError', async () => {
    respond = (_b, i) =>
      i === 0
        ? { status: 200, body: ippResponse(0x0000, { 'document-format-supported': ['image/jpeg'] }) }
        : { status: 200, body: ippResponse(0x0abc, {}) };
    const out = await printer().print(request());
    expect(out.printError).toContain('0x0abc');
  });

  it('never throws — an unreachable printer becomes printed:false', async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const out = await printer().print(request());
    expect(out.printed).toBe(false);
    expect(typeof out.printError).toBe('string');
    server = http.createServer(() => {});
  });

  it('adds print-scaling only when the printer advertises support', async () => {
    respond = (_b, i) =>
      i === 0
        ? {
            status: 200,
            body: ippResponse(0x0000, {
              'document-format-supported': ['image/jpeg'],
              'print-scaling-supported': ['fit', 'none'],
            }),
          }
        : { status: 200, body: ippResponse(0x0000, {}) };
    await printer().print(request());
    expect((received[1] as Buffer).toString('ascii')).toContain('print-scaling');
  });
});

describe('ipp printer — HTTP 426 upgrades to IPPS', () => {
  it('re-issues the request over https on the same advertised port', async () => {
    const urls: string[] = [];
    const fake: LanHttp = async (opts) => {
      urls.push(opts.url);
      if (urls.length === 1) return { status: 426, headers: {}, body: Buffer.alloc(0) };
      return {
        status: 200,
        headers: {},
        body: ippResponse(0x0000, { 'document-format-supported': ['image/jpeg'] }),
      };
    };
    const out = await printer(undefined, fake).print(request());
    expect(urls[0]?.startsWith('http://')).toBe(true);
    expect(urls[1]?.startsWith('https://')).toBe(true);
    expect(urls[1]).toBe(printerUrl.replace('ipp:', 'https:'));
    expect(out.printed).toBe(true);
  });
});

/**
 * 🔴 これは口径ガード（この repo の SqlScopeTest と同じ流儀）。
 *
 * 「jpeg → pdf へ降りるか」を **printError の文字列一致**で決めていると、
 * 状態名の文言を整えた瞬間に降格が黙って止まる。しかも実在のコードでは
 * `statusName(0x040A)` に 'document-format-not-supported' が含まれるので、
 * **振る舞いのテストではその違いが出ない**（0x040A も 0x0506 も両方とも同じ結果になる）。
 * 差が出ないものは、ソースを見て固定するしかない。
 */
describe('ipp demotion is decided numerically, not by matching human-readable text', () => {
  const source = readFileSync(path.join(__dirname, 'ipp.ts'), 'utf8');
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

  it('found the source it means to scan (guard against a vacuous pass)', () => {
    expect(code).toContain('createIppPrinter');
    expect(code).toContain('DOCUMENT_FORMAT_NOT_SUPPORTED');
  });

  it('never branches on the text of printError', () => {
    expect(code).not.toMatch(/printError[?.]*\.includes/);
    expect(code).not.toContain("includes('document-format-not-supported')");
  });

  it('compares the numeric status constant instead', () => {
    expect(code).toMatch(/statusCode\s*!==\s*IPP_STATUS\.DOCUMENT_FORMAT_NOT_SUPPORTED/);
  });
});

describe('the request our encoder builds is decodable by our decoder', () => {
  it('round-trips the operation attributes', async () => {
    await printer().print(request());
    const job = decodeResponse(Buffer.concat([H('0200 0000 00000001'), (received[1] as Buffer).subarray(8)]));
    expect(findValues(job, 'document-format')).toEqual(['image/jpeg']);
    expect(findValues(job, 'attributes-charset')).toEqual(['utf-8']);
  });
});
