import { describe, it, expect, vi } from 'vitest';
import type { LanHttp } from '../net/lanHttp';
import { createSlipIppPrinter } from './slipIpp';
import { decodeResponse, encodeRequest, findValues, IPP_OP, IPP_TAG } from './ippCodec';

function response(status = 0, attrs: Record<string, (string | number | boolean)[]> = {}) {
  return { status: 200, headers: {}, body: encodeRequest({ version: [2, 0], operationId: status,
    requestId: 1, operationAttributes: Object.entries(attrs).map(([name, values]) => ({
      name, values, tag: typeof values[0] === 'number' ? IPP_TAG.INTEGER : typeof values[0] === 'boolean' ? IPP_TAG.BOOLEAN : IPP_TAG.KEYWORD,
    })) }) };
}
const CAP = { 'document-format-supported': ['image/jpeg'], 'print-scaling-supported': ['none'],
  'sides-supported': ['one-sided'], 'media-source-supported': ['main'],
  'operations-supported': [IPP_OP.CREATE_JOB, IPP_OP.SEND_DOCUMENT, IPP_OP.PRINT_JOB, IPP_OP.GET_JOB_ATTRIBUTES],
  'multiple-document-jobs-supported': [true], 'printer-is-accepting-jobs': [true] };
function harness(group = true, sleep?: (ms: number) => Promise<void>) {
  const calls: Buffer[] = [];
  const http = vi.fn(async (req: Parameters<LanHttp>[0]) => {
    calls.push(req.body!);
    const op = req.body!.readUInt16BE(2);
    return response(0, op === IPP_OP.GET_PRINTER_ATTRIBUTES ? { ...CAP, 'operations-supported': group ? CAP['operations-supported'] : [2, 9] }
      : op === IPP_OP.CREATE_JOB || op === IPP_OP.PRINT_JOB ? { 'job-id': [17] }
      : op === IPP_OP.GET_JOB_ATTRIBUTES ? { 'job-state': [9] } : {});
  });
  return { http, calls, printer: createSlipIppPrinter({ printerUrl: 'ipps://test:631/ipp/print', mediaSource: 'main', http, timeoutMs: 1000,
    ...(sleep ? { sleep } : {}) }) };
}
describe('slip IPP contract', () => {
  it('one job contains every page, actual-size A4 single-side cassette1', async () => {
    const h = harness(); expect(await h.printer.print(1, [Buffer.from('page1'), Buffer.from('page2')])).toEqual({ printed: true });
    expect(h.calls.map(b => b.readUInt16BE(2))).toEqual([11, 5, 6, 6]);
    const c = decodeResponse(h.calls[1]!);
    expect(findValues(c, 'ipp-attribute-fidelity')).toEqual([true]);
    expect(findValues(c, 'copies')).toEqual([1]);
    expect(findValues(c, 'sides')).toEqual(['one-sided']);
    expect(findValues(c, 'print-scaling')).toEqual(['none']);
    expect(h.calls[1]!.includes(Buffer.from('main'))).toBe(true);
    expect(findValues(decodeResponse(h.calls[2]!), 'last-document')).toEqual([false]);
    expect(findValues(decodeResponse(h.calls[3]!), 'last-document')).toEqual([true]);
  });
  it('uses ordered Print-Job pages only if printer lacks grouped operations', async () => {
    const h = harness(false); await h.printer.print(1, [Buffer.from('1'), Buffer.from('2')]);
    expect(h.calls.map(b => b.readUInt16BE(2))).toEqual([11, 2, 9, 2]);
  });
  it('ambiguous Send-Document does not retry paper; tries only cancel', async () => {
    const h = harness(); h.http.mockImplementationOnce(async req => { h.calls.push(req.body!); return response(0, CAP); });
    h.http.mockImplementationOnce(async req => { h.calls.push(req.body!); return response(0, { 'job-id': [17] }); });
    h.http.mockImplementationOnce(async req => { h.calls.push(req.body!); throw new Error('lost response'); });
    expect((await h.printer.print(1, [Buffer.from('1'), Buffer.from('2')])).printed).toBe(false);
    expect(h.calls.map(b => b.readUInt16BE(2))).toEqual([11, 5, 6, 8]);
  });
  it('refuses unsupported source or scaling before creating a job', async () => {
    const h = harness(); h.http.mockImplementationOnce(async req => { h.calls.push(req.body!); return response(0, { ...CAP, 'media-source-supported': ['rear'] }); });
    expect((await h.printer.print(1, [Buffer.from('1')])).printed).toBe(false);
    expect(h.calls).toHaveLength(1);
  });
  it('rechecks job validity before creating a physical job', async () => {
    const h = harness();
    const beforeSubmit = vi.fn(async () => { throw new Error('expired'); });
    expect((await h.printer.print(1, [Buffer.from('1')], { beforeSubmit })).printed).toBe(false);
    expect(h.calls.map(b => b.readUInt16BE(2))).toEqual([11]);
  });
  it('stops following pages if validity changes; never retries accepted paper', async () => {
    const h = harness(false);
    const beforeSubmit = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('changed'));
    expect(await h.printer.print(1, [Buffer.from('1'), Buffer.from('2')], { beforeSubmit }))
      .toEqual({ printed: false, printError: 'SLIP_PRINT_PARTIAL_OR_UNKNOWN' });
    expect(h.calls.map(b => b.readUInt16BE(2))).toEqual([11, 2, 9]);
  });
  it('actual Epson capabilities choose sequential jobs even with Create/Send available', async () => {
    const h = harness();
    h.http.mockImplementationOnce(async req => { h.calls.push(req.body!); return response(0, { ...CAP, 'multiple-document-jobs-supported': [false] }); });
    expect(await h.printer.print(1, [Buffer.from('1'), Buffer.from('2')])).toEqual({ printed: true });
    expect(h.calls.map(b => b.readUInt16BE(2))).toEqual([11, 2, 9, 2]);
    expect(findValues(decodeResponse(h.calls[0]!), 'requested-attributes')).toContain('multiple-document-jobs-supported');
  });
  it('cancelled previous page prevents sending the next one, without physical retries', async () => {
    const h = harness(false);
    h.http.mockImplementation(async req => {
      h.calls.push(req.body!); const op = req.body!.readUInt16BE(2);
      return response(0, op === 11 ? { ...CAP, 'multiple-document-jobs-supported': [false] }
        : op === 2 ? { 'job-id': [17] } : op === 9 ? { 'job-state': [7] } : {});
    });
    expect((await h.printer.print(1, [Buffer.from('1'), Buffer.from('2')])).printError).toBe('SLIP_PRINT_PARTIAL_OR_UNKNOWN');
    expect(h.calls.map(b => b.readUInt16BE(2))).toEqual([11, 2, 9, 8]);
  });
  it('waits for a processing page to complete before sending the next page', async () => {
    const sleep = vi.fn(async () => undefined);
    const h = harness(false, sleep);
    let stateReads = 0;
    h.http.mockImplementation(async req => {
      h.calls.push(req.body!); const op = req.body!.readUInt16BE(2);
      return response(0, op === 11 ? { ...CAP, 'multiple-document-jobs-supported': [false] }
        : op === 2 ? { 'job-id': [17] } : op === 9 ? { 'job-state': [++stateReads === 1 ? 5 : 9] } : {});
    });
    expect(await h.printer.print(1, [Buffer.from('1'), Buffer.from('2')])).toEqual({ printed: true });
    expect(h.calls.map(b => b.readUInt16BE(2))).toEqual([11, 2, 9, 9, 2]);
    expect(sleep).toHaveBeenCalledExactlyOnceWith(500);
  });
  it('budget expiry while waiting stops before the next page and never retries paper', async () => {
    let now = 1_000;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    try {
      const sleep = vi.fn(async () => { now += 90_001; });
      const h = harness(false, sleep);
      h.http.mockImplementation(async req => {
        h.calls.push(req.body!); const op = req.body!.readUInt16BE(2);
        return response(0, op === 11 ? { ...CAP, 'multiple-document-jobs-supported': [false] }
          : op === 2 ? { 'job-id': [17] } : op === 9 ? { 'job-state': [5] } : {});
      });
      expect(await h.printer.print(1, [Buffer.from('1'), Buffer.from('2')]))
        .toEqual({ printed: false, printError: 'SLIP_PRINT_PARTIAL_OR_UNKNOWN' });
      expect(h.calls.map(b => b.readUInt16BE(2))).toEqual([11, 2, 9]);
      expect(sleep).toHaveBeenCalledExactlyOnceWith(500);
    } finally {
      clock.mockRestore();
    }
  });
  it('does not send any page if ordered completion cannot be observed', async () => {
    const h = harness();
    h.http.mockImplementationOnce(async req => { h.calls.push(req.body!); return response(0, {
      ...CAP, 'multiple-document-jobs-supported': [false], 'operations-supported': [2, 5, 6],
    }); });
    expect((await h.printer.print(1, [Buffer.from('1'), Buffer.from('2')])).printed).toBe(false);
    expect(h.calls.map(b => b.readUInt16BE(2))).toEqual([11]);
  });
});
