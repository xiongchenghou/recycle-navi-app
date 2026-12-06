import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { ApiClient } from '../api/client';
import type { SlipPrintJob } from '../api/types';
import type { AgentState } from './agentState';
import type { SlipPrinter } from '../print/slipIpp';
import type { Logger } from '../log';
import { rasterSlipPdf } from '../print/slipPdfRaster';

export interface SlipPrintRunner { run(job: SlipPrintJob): Promise<void> }
export function createSlipPrintRunner(deps: {
  api: ApiClient; state: AgentState; printer: SlipPrinter; journalDir: string; logger: Logger;
  raster?: typeof rasterSlipPdf;
  now?: () => number;
}): SlipPrintRunner {
  return {
    async run(job) {
      const report = deps.api.slipPrintResult;
      const download = deps.api.slipPdf;
      if (!report || !download) return;
      const validity = deps.api.slipPrintValidity;
      if (deps.state.isBusy()) { await report(job.id, { printed: false, printError: 'AGENT_BUSY' }); return; }
      deps.state.setBusy(true);
      try {
        await fs.mkdir(deps.journalDir, { recursive: true });
        try {
          // Survives process restart: replaying the same job never resubmits paper.
          const file = await fs.open(path.join(deps.journalDir, `${job.id}.claimed`), 'wx', 0o600);
          await file.close();
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code === 'EEXIST') {
            deps.logger.warn('slip_print_replay_skipped', { jobId: job.id }); return;
          }
          throw e;
        }
        let outcome;
        // 紙をプリンタへ渡し始めたか。渡す前の失敗は「刷っていない」と確定するので、画面は通常の印刷へ切り替えてよい（Claude 審査 B2）
        let sending = false;
        try {
          if (!validity) throw new Error('print validity unavailable');
          const now = deps.now ?? Date.now;
          // A finite total budget also prevents a resumed, stale conversion from submitting paper.
          let deadline = now() + 90_000;
          const beforeSubmit = async () => {
            const started = now();
            if (started >= deadline) throw new Error('print deadline exceeded');
            const current = await validity(job.id);
            if (!current.ok) throw new Error('print job invalid');
            const remaining = Date.parse(current.data.expiresAt) - Date.parse(current.data.serverTime);
            if (!Number.isFinite(remaining) || remaining <= 0) throw new Error('print job expired');
            deadline = Math.min(deadline, started + remaining);
            if (now() >= deadline) throw new Error('print deadline exceeded');
          };
          await beforeSubmit();
          const pdf = await download(job.id);
          if (!pdf.ok) throw new Error('PDF unavailable');
          const pages = await (deps.raster ?? rasterSlipPdf)(pdf.data);
          await beforeSubmit();
          sending = true;
          outcome = await deps.printer.print(job.id, pages, { beforeSubmit, remainingMs: () => deadline - now() });
        } catch {
          outcome = { printed: false, printError: sending ? 'SLIP_PRINT_UNCONFIRMED' : 'SLIP_PRINT_NOT_SENT' };
        }
        // Retry only the idempotent acknowledgement, never the physical operation.
        for (let n = 0; n < 3; n++) {
          if ((await report(job.id, outcome)).ok) return;
        }
        deps.logger.warn('slip_print_report_unconfirmed', { jobId: job.id });
      } catch {
        // A failed durable claim must not submit paper or remain silently claimed.
        await report(job.id, { printed: false, printError: 'SLIP_PRINT_UNCONFIRMED' });
        deps.logger.warn('slip_print_claim_failed', { jobId: job.id });
      } finally { deps.state.setBusy(false); }
    },
  };
}
