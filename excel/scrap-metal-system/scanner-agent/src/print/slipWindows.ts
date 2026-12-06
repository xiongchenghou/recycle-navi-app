import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { Logger } from '../log';
import { lastJsonLine, POWERSHELL_BASE_ARGS, type PowerShellRunner } from '../util/powershell';
import type { SlipPrinter } from './slipIpp';

/**
 * 伝票を Windows の公式ドライバ経由で刷る（`scripts/print-slip.ps1`）。`SLIP_PRINTER_NAME` を書いた PC だけ。
 *
 * IPP へ JPEG を直接送る経路はプリンタ本体が写真を解いてから刷るので遅い
 * （2026-10-13 事務所 PC 実測: 同じ画像で IPP 18.2 秒／普通紙＋標準品質でも 14.4 秒、
 * ドライバ経由は Chrome と同じ速さ —— 大王が実紙で確認して、こちらへ切り替えると裁定）。
 *
 * 全ページを 1 つのスプールジョブで渡す（ページ順はスプーラが守る）。紙を刷り直すことはしない。
 */
export function createSlipWindowsPrinter(deps: {
  scriptPath: string; printerName: string; tempDir: string; run: PowerShellRunner; timeoutMs: number; logger: Logger;
}): SlipPrinter {
  return {
    async print(jobId, pages, guard) {
      let dir: string | undefined;
      // スプーラへ渡し始めたか。渡す前の失敗だけが SLIP_PRINT_NOT_SENT（画面がそのまま Chrome で刷ってよい）
      let sending = false;
      try {
        if (pages.length === 0) throw new Error('no slip pages');
        await fs.mkdir(deps.tempDir, { recursive: true });
        dir = await fs.mkdtemp(path.join(deps.tempDir, `slip-${jobId}-`));
        for (let i = 0; i < pages.length; i++) {
          await fs.writeFile(path.join(dir, `page-${String(i + 1).padStart(3, '0')}.jpg`), pages[i]!);
        }
        await guard?.beforeSubmit();
        const timeoutMs = Math.max(1000, Math.min(deps.timeoutMs, guard?.remainingMs?.() ?? deps.timeoutMs));
        sending = true;
        const result = await deps.run(
          [...POWERSHELL_BASE_ARGS, deps.scriptPath, '-ImageDir', dir, '-PrinterName', deps.printerName], timeoutMs);
        if (result.timedOut) {
          deps.logger.warn('slip_windows_print_timeout', { jobId });
          return { printed: false, printError: 'SLIP_PRINT_UNCONFIRMED' };
        }
        const payload = lastJsonLine(result.stdout);
        if (payload?.ok === true && result.code === 0) {
          if (payload.pages === pages.length) return { printed: true };
          // 渡した頁数とスプーラへ流れた頁数が違う＝途中で止まった。紙が何枚出たかは分からない。
          deps.logger.warn('slip_windows_print_page_mismatch', { jobId, sent: pages.length, spooled: payload.pages });
          return { printed: false, printError: 'SLIP_PRINT_UNCONFIRMED' };
        }
        const code = typeof payload?.code === 'number' ? payload.code : undefined;
        // ⚠️ message は Windows の生エラー。ログには分類だけを残す。
        deps.logger.warn('slip_windows_print_failed', { jobId, exitCode: code ?? result.code });
        // スクリプト自身が 1/2/4 と答えた＝スプーラへ渡す前に止まった。3・JSON 無し（powershell ごと落ちた）は紙が出たか分からない。
        return { printed: false, printError: code === 1 || code === 2 || code === 4 ? 'SLIP_PRINT_NOT_SENT' : 'SLIP_PRINT_UNCONFIRMED' };
      } catch {
        return { printed: false, printError: sending ? 'SLIP_PRINT_UNCONFIRMED' : 'SLIP_PRINT_NOT_SENT' };
      } finally {
        if (dir !== undefined) await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
      }
    },
  };
}
