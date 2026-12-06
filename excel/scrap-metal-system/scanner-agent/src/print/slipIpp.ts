import type { LanHttp } from '../net/lanHttp';
import { ippUrlToHttp } from './ipp';
import {
  buildGetPrinterAttributes, buildSlipJob, buildSlipDocument, buildSlipCancel, buildSlipJobStatus,
  DEFAULT_REQUESTED_ATTRIBUTES,
  decodeResponse, findValues, IPP_OP, IPP_STATUS, readPrinterReadiness, statusName,
  type IppVersion,
} from './ippCodec';
import type { PrintOutcome } from './PrinterBackend';

export interface SlipPrintGuard { beforeSubmit(): Promise<void>; remainingMs?(): number }
export interface SlipPrinter { print(jobId: number, pages: Buffer[], guard?: SlipPrintGuard): Promise<PrintOutcome> }

/** No Print-Job retry: a missing response could still have printed the paper. */
export function createSlipIppPrinter(options: {
  printerUrl: string; mediaSource: string; http: LanHttp; timeoutMs: number;
  sleep?: (ms: number) => Promise<void>;
}): SlipPrinter {
  let requestId = 0;
  const { printerUrl, http, timeoutMs } = options;
  return {
    async print(jobId, pages, guard) {
      const endAt = Date.now() + 90_000;
      const remaining = () => {
        const ms = Math.min(timeoutMs, endAt - Date.now(), guard?.remainingMs?.() ?? Number.POSITIVE_INFINITY);
        if (ms <= 0) throw new Error('slip print budget exhausted');
        return ms;
      };
      let secure = printerUrl.startsWith('ipps:');
      let version: IppVersion = [2, 0];
      let physicalJobId: number | undefined;
      let submitted = 0;
      async function send(body: Buffer) {
        const result = await http({ url: ippUrlToHttp(printerUrl, secure), method: 'POST',
          headers: { 'Content-Type': 'application/ipp' }, body, timeoutMs: remaining() });
        if (result.status !== 200) throw new Error(`IPP HTTP ${result.status}`);
        const decoded = decodeResponse(result.body);
        // Attribute substitution cannot satisfy the actual-size/tray contract.
        if (decoded.statusCode !== IPP_STATUS.SUCCESSFUL_OK) throw new Error(statusName(decoded.statusCode));
        return decoded;
      }
      async function waitForCompleted(id: number) {
        while (true) {
          const status = await send(buildSlipJobStatus({ printerUri: printerUrl, requestId: ++requestId, jobId: id, version }));
          const state = Number(findValues(status, 'job-state')[0]);
          if (state === 9) return;
          if (!Number.isInteger(state) || state < 3 || state >= 7) throw new Error('previous page did not complete');
          remaining();
          await (options.sleep ?? (ms => new Promise<void>(resolve => setTimeout(resolve, ms))))(500);
        }
      }
      try {
        if (pages.length === 0) throw new Error('no slip pages');
        let attrs;
        for (let attempt = 0; attempt < 3; attempt++) {
          const out = await http({ url: ippUrlToHttp(printerUrl, secure), method: 'POST',
            headers: { 'Content-Type': 'application/ipp' },
            body: buildGetPrinterAttributes({ printerUri: printerUrl, requestId: ++requestId, version,
              requestedAttributes: [...DEFAULT_REQUESTED_ATTRIBUTES, 'multiple-document-jobs-supported'] }), timeoutMs: remaining() });
          if (out.status === 426 && !secure) { secure = true; continue; }
          if (out.status !== 200) throw new Error(`IPP HTTP ${out.status}`);
          attrs = decodeResponse(out.body);
          if (attrs.statusCode === IPP_STATUS.VERSION_NOT_SUPPORTED && version[0] === 2) {
            version = [1, 1]; attrs = undefined; continue;
          }
          if (attrs.statusCode !== 0) throw new Error(statusName(attrs.statusCode));
          break;
        }
        if (!attrs) throw new Error('IPP negotiation failed');
        const ready = readPrinterReadiness(attrs);
        if (!ready.ready) throw new Error(ready.reason);
        for (const [attribute, required] of [
          ['document-format-supported', 'image/jpeg'], ['print-scaling-supported', 'none'],
          ['sides-supported', 'one-sided'], ['media-source-supported', options.mediaSource],
        ]) {
          if (!findValues(attrs, attribute!).map(String).includes(required!)) throw new Error(`unsupported ${attribute}`);
        }
        const operations = findValues(attrs, 'operations-supported');
        // Create-Job + Send-Document does not mean multiple Documents are supported (RFC 8011 §5.4.16).
        const grouped = operations.includes(IPP_OP.CREATE_JOB) && operations.includes(IPP_OP.SEND_DOCUMENT)
          && (pages.length === 1 || findValues(attrs, 'multiple-document-jobs-supported').includes(true));
        if (!grouped && (!operations.includes(IPP_OP.PRINT_JOB)
          || (pages.length > 1 && !operations.includes(IPP_OP.GET_JOB_ATTRIBUTES)))) throw new Error('ordered pages unsupported');
        if (grouped) {
          await guard?.beforeSubmit();
          const created = await send(buildSlipJob({ printerUri: printerUrl, requestId: ++requestId,
            jobName: `slip-${jobId}`, mediaSource: options.mediaSource, version, createJob: true }));
          const id = Number(findValues(created, 'job-id')[0]);
          if (!Number.isInteger(id) || id <= 0) throw new Error('missing physical job-id');
          physicalJobId = id;
        }
        for (let i = 0; i < pages.length; i++) {
          const data = pages[i]!;
          await guard?.beforeSubmit();
          const accepted = await send(!grouped
            ? buildSlipJob({ printerUri: printerUrl, requestId: ++requestId, jobName: `slip-${jobId}-${i + 1}`,
              mediaSource: options.mediaSource, version, createJob: false, data })
            : buildSlipDocument({ printerUri: printerUrl, requestId: ++requestId, jobId: physicalJobId!,
              version, lastDocument: i === pages.length - 1, data }));
          submitted++;
          if (!grouped) {
            const id = Number(findValues(accepted, 'job-id')[0]);
            if (!Number.isInteger(id) || id <= 0) throw new Error('missing physical job-id');
            physicalJobId = id;
            if (i < pages.length - 1) {
              // Epson supports only one Document per job. Do not send page 2 while page 1 is busy.
              await waitForCompleted(id);
              physicalJobId = undefined;
            }
          }
        }
        return { printed: true };
      } catch {
        // Best-effort cancel does not prove that previously accepted pages did not print.
        if (physicalJobId !== undefined) {
          try { await send(buildSlipCancel({ printerUri: printerUrl, requestId: ++requestId, jobId: physicalJobId, version })); } catch { /* report uncertainty */ }
        }
        return { printed: false, printError: submitted > 0 ? 'SLIP_PRINT_PARTIAL_OR_UNKNOWN' : 'SLIP_PRINT_UNCONFIRMED' };
      }
    },
  };
}
