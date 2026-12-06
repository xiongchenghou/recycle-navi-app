import { describe, expect, it } from 'vitest';
import {
  buildGetPrinterAttributes,
  buildPrintJob,
  decodeResponse,
  findValues,
  IPP_STATUS,
  IPP_TAG,
  isSuccess,
  statusName,
} from './ippCodec';

const A = (s: string) => Buffer.from(s, 'ascii');
const H = (s: string) => Buffer.from(s.replace(/\s+/g, ''), 'hex');

const URI = 'ipp://printer/ipp/print'; // 23 バイト = 0x17

describe('encode — Get-Printer-Attributes golden buffer', () => {
  it('matches byte for byte', () => {
    const actual = buildGetPrinterAttributes({
      printerUri: URI,
      requestId: 1,
      requestedAttributes: ['printer-state', 'document-format-supported'],
    });

    const expected = Buffer.concat([
      H('0200'), // IPP/2.0
      H('000b'), // Get-Printer-Attributes
      H('00000001'), // request-id
      H('01'), // operation-attributes-tag
      H('47 0012'),
      A('attributes-charset'),
      H('0005'),
      A('utf-8'),
      H('48 001b'),
      A('attributes-natural-language'),
      H('0002'),
      A('en'),
      H('45 000b'),
      A('printer-uri'),
      H('0017'),
      A(URI),
      H('44 0014'),
      A('requested-attributes'),
      H('000d'),
      A('printer-state'),
      // 追加値は name-length = 0 で並べる。これが多値の唯一の表現。
      H('44 0000 0019'),
      A('document-format-supported'),
      H('03'), // end-of-attributes-tag
    ]);

    expect(actual.equals(expected)).toBe(true);
  });

  // 手書きエンコーダが client-error-bad-request を食らう一番よくある原因。
  it('puts attributes-charset and attributes-natural-language first, in that order', () => {
    const buf = buildGetPrinterAttributes({ printerUri: URI, requestId: 1 });
    const charsetAt = buf.indexOf(Buffer.from('attributes-charset', 'ascii'));
    const langAt = buf.indexOf(Buffer.from('attributes-natural-language', 'ascii'));
    const uriAt = buf.indexOf(Buffer.from('printer-uri', 'ascii'));
    // ヘッダ8 (version2 + op2 + requestId4) + group-tag1 + value-tag1 + name-length2 = 12
    expect(charsetAt).toBe(12);
    expect(charsetAt).toBeLessThan(langAt);
    expect(langAt).toBeLessThan(uriAt);
  });

  it('writes lengths big-endian', () => {
    const buf = buildGetPrinterAttributes({ printerUri: URI, requestId: 0x01020304 });
    expect(buf.subarray(4, 8).equals(H('01020304'))).toBe(true);
  });

  it('can be told to speak IPP/1.1', () => {
    const buf = buildGetPrinterAttributes({ printerUri: URI, requestId: 1, version: [1, 1] });
    expect(buf.subarray(0, 2).equals(H('0101'))).toBe(true);
  });

  it('asks for the attributes the probe reports on', () => {
    const buf = buildGetPrinterAttributes({ printerUri: URI, requestId: 1 });
    const s = buf.toString('ascii');
    for (const name of [
      'document-format-supported',
      'printer-state',
      'printer-state-reasons',
      'printer-is-accepting-jobs',
      'media-default',
      'print-color-mode-supported',
      'print-scaling-supported',
      'printer-make-and-model',
      'ipp-versions-supported',
    ]) {
      expect(s).toContain(name);
    }
  });
});

describe('encode — Print-Job golden buffer', () => {
  it('matches byte for byte, document bytes last', () => {
    const data = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    const actual = buildPrintJob({
      printerUri: URI,
      requestId: 7,
      jobName: 'license-9-FRONT',
      documentFormat: 'image/jpeg',
      printColorMode: 'monochrome',
      data,
    });

    const expected = Buffer.concat([
      H('0200 0002 00000007'),
      H('01'),
      H('47 0012'),
      A('attributes-charset'),
      H('0005'),
      A('utf-8'),
      H('48 001b'),
      A('attributes-natural-language'),
      H('0002'),
      A('en'),
      H('45 000b'),
      A('printer-uri'),
      H('0017'),
      A(URI),
      H('42 0014'),
      A('requesting-user-name'),
      H('0014'),
      A('recycle-navi-scanner'),
      H('42 0008'),
      A('job-name'),
      H('000f'),
      A('license-9-FRONT'),
      H('49 000f'),
      A('document-format'),
      H('000a'),
      A('image/jpeg'),
      H('02'), // job-attributes-tag
      H('21 0006'),
      A('copies'),
      H('0004 00000001'),
      H('44 0005'),
      A('media'),
      H('0010'),
      A('iso_a4_210x297mm'),
      H('44 0005'),
      A('sides'),
      H('0009'),
      A('one-sided'),
      H('44 0010'),
      A('print-color-mode'),
      H('000a'),
      A('monochrome'),
      H('03'),
      data,
    ]);

    expect(actual.equals(expected)).toBe(true);
  });

  it('adds print-scaling only when asked', () => {
    const base = {
      printerUri: URI,
      requestId: 1,
      jobName: 'j',
      documentFormat: 'image/jpeg',
      data: Buffer.alloc(0),
    };
    expect(buildPrintJob(base).toString('ascii')).not.toContain('print-scaling');
    expect(buildPrintJob({ ...base, printScaling: 'fit' }).toString('ascii')).toContain('print-scaling');
  });

  it('escapes nothing — the job name goes on the wire verbatim', () => {
    const buf = buildPrintJob({
      printerUri: URI,
      requestId: 1,
      jobName: 'license-42-BACK',
      documentFormat: 'application/pdf',
      data: Buffer.alloc(0),
    });
    expect(buf.toString('ascii')).toContain('license-42-BACK');
    expect(buf.toString('ascii')).toContain('application/pdf');
  });
});

describe('decode', () => {
  const response = Buffer.concat([
    H('0200 0000 00000001'), // version, successful-ok, request-id
    H('01'),
    H('47 0012'),
    A('attributes-charset'),
    H('0005'),
    A('utf-8'),
    H('04'), // printer-attributes-tag
    H('44 0019'),
    A('document-format-supported'),
    H('000a'),
    A('image/jpeg'),
    H('44 0000 000f'),
    A('application/pdf'),
    H('23 000d'),
    A('printer-state'),
    H('0004 00000003'),
    H('22 0019'),
    A('printer-is-accepting-jobs'),
    H('0001 01'),
    H('32 0012'),
    A('printer-resolution'),
    H('0009 00000258 00000258 03'),
    // 未知の value-tag。長さぶん飛ばして続きを読めなければならない。
    H('5f 0007'),
    A('mystery'),
    H('0003'),
    A('abc'),
    H('03'),
  ]);

  it('reads the header', () => {
    const r = decodeResponse(response);
    expect(r.version).toEqual([2, 0]);
    expect(r.statusCode).toBe(IPP_STATUS.SUCCESSFUL_OK);
    expect(r.requestId).toBe(1);
  });

  it('reads multi-valued keywords', () => {
    expect(findValues(decodeResponse(response), 'document-format-supported')).toEqual([
      'image/jpeg',
      'application/pdf',
    ]);
  });

  it('reads integers, enums and booleans', () => {
    const r = decodeResponse(response);
    expect(findValues(r, 'printer-state')).toEqual([3]);
    expect(findValues(r, 'printer-is-accepting-jobs')).toEqual([true]);
  });

  it('reads a resolution as a readable string', () => {
    expect(findValues(decodeResponse(response), 'printer-resolution')).toEqual(['600x600dpi']);
  });

  it('skips an unknown value tag without losing the rest', () => {
    const r = decodeResponse(response);
    expect(findValues(r, 'mystery')).toHaveLength(1);
    expect(r.groups.some((g) => g.tag === IPP_TAG.PRINTER_ATTRIBUTES)).toBe(true);
  });

  it('returns [] for an attribute the printer did not send', () => {
    expect(findValues(decodeResponse(response), 'print-scaling-supported')).toEqual([]);
  });

  it('decodes the error codes we branch on', () => {
    const err = (code: string) => decodeResponse(Buffer.concat([H('0200'), H(code), H('00000001'), H('03')]));
    expect(err('040a').statusCode).toBe(IPP_STATUS.DOCUMENT_FORMAT_NOT_SUPPORTED);
    expect(err('0503').statusCode).toBe(IPP_STATUS.VERSION_NOT_SUPPORTED);
    expect(isSuccess(err('040a').statusCode)).toBe(false);
    expect(isSuccess(0x0000)).toBe(true);
    expect(isSuccess(0x0002)).toBe(true); // ok-conflicting-attributes
  });

  it('names the codes it knows and carries the unknown ones through', () => {
    expect(statusName(0x040a)).toContain('document-format-not-supported');
    expect(statusName(0x0abc)).toContain('0x0abc');
  });

  it('throws on a truncated body rather than inventing values', () => {
    expect(() => decodeResponse(response.subarray(0, 20))).toThrowError();
    expect(() => decodeResponse(H('0200'))).toThrowError();
  });
});
