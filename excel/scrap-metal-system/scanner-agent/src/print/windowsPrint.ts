import type { Logger } from '../log';
import { lastJsonLine, POWERSHELL_BASE_ARGS, type PowerShellRunner } from '../util/powershell';
import type { PrinterBackend, PrintOutcome, PrintRequest } from './PrinterBackend';

/**
 * Windows のスプーラ経由で印刷する逃げ道。IPP がどの形式も受けない機器と、
 * IPP がそもそも通らない構成のため。実処理は `scripts/print-image.ps1`
 * （`System.Drawing.Printing.PrintDocument`）。
 *
 * 採らなかった手段と理由:
 *   - `Start-Process -Verb Print` … PDF ハンドラの登録に依存し、GUI を起こす。
 *     事務所の人が Excel を触っている最中に前面を奪う可能性がある
 *   - `rundll32 shimgvw.dll,ImageView_PrintTo` … Windows 10/11 で壊れている
 */

export interface WindowsPrintOptions {
  scriptPath: string;
  /** 空ならば Windows の既定プリンタ。 */
  printerName?: string;
  /**
   * 'color' か 'monochrome'。IPP 経路の {@link IppOptions.colorMode} と同じ語彙
   * （揃えておかないと、経路を IPP↔Windows で切り替えた日に色だけ変わる）。
   *
   * 🔴 **必須。省略可にすると、config.ts の既定値変更がここへ伝わらない経路が生まれる**
   * ——IPP 側 {@link IppOptions.colorMode} も同じ理由で必須にしてある。
   */
  colorMode: string;
  requestTimeoutMs: number;
}

export interface WindowsPrintDeps {
  options: WindowsPrintOptions;
  run: PowerShellRunner;
  logger: Logger;
}

export function createWindowsPrinter(deps: WindowsPrintDeps): PrinterBackend {
  const { options: opt, run, logger } = deps;

  return {
    name: 'windows',
    async validateConfiguration() {
      try {
        const result = await run(
          [
            ...POWERSHELL_BASE_ARGS,
            opt.scriptPath,
            '-ProbeConfiguration',
            ...(opt.printerName ? ['-PrinterName', opt.printerName] : []),
            '-ColorMode',
            opt.colorMode,
          ],
          Math.min(opt.requestTimeoutMs, 20_000)
        );
        if (result.timedOut) {
          return { ok: false, code: 'WINDOWS_PRINTER_CHECK_TIMEOUT', detail: 'probe timed out' };
        }
        const payload = lastJsonLine(result.stdout);
        if (payload?.ok === true && result.code === 0) return { ok: true };
        const code = typeof payload?.code === 'number' ? payload.code : result.code;
        return {
          ok: false,
          code: code === 5 ? 'PRINT_COLOR_UNSUPPORTED' : 'WINDOWS_PRINTER_CONFIGURATION_FAILED',
          detail: `probe exit ${code}`,
        };
      } catch (e) {
        return {
          ok: false,
          code: 'WINDOWS_PRINTER_CONFIGURATION_FAILED',
          detail: e instanceof Error ? e.name : 'unknown',
        };
      }
    },
    async print(req: PrintRequest): Promise<PrintOutcome> {
      const timeoutMs = Math.max(1000, req.deadline.clamp(opt.requestTimeoutMs));
      try {
        const result = await run(
          [
            ...POWERSHELL_BASE_ARGS,
            opt.scriptPath,
            '-Image',
            req.imagePath,
            ...(opt.printerName ? ['-PrinterName', opt.printerName] : []),
            '-ColorMode',
            opt.colorMode,
          ],
          timeoutMs
        );

        if (result.timedOut) {
          return { printed: false, printError: `windows print timed out after ${timeoutMs}ms` };
        }

        const payload = lastJsonLine(result.stdout);
        if (!payload) {
          logger.warn('windows_print_no_json_line', { exitCode: result.code });
          return { printed: false, printError: `windows print produced no result (exit ${result.code})` };
        }
        if (payload.ok === true) {
          // 🔴 彩色を頼んだのに機器がカラー非対応なら、紙は黙って灰色で出る。
          //    誰も気づけない形なので、ここで1行だけ残す（紙の色は後から確かめられない）。
          if (opt.colorMode !== 'monochrome' && payload.supportsColor === false) {
            logger.warn('windows_print_color_unsupported', { requested: opt.colorMode });
          }
          return { printed: true };
        }

        const code = typeof payload.code === 'number' ? payload.code : result.code || 1;
        // ⚠️ payload.message は Windows の生エラー（パス・利用者名が混ざる）。
        //    ログにだけ残し、DB と画面に出る printError には短い分類だけを載せる。
        logger.warn('windows_print_failed', { exitCode: code });
        return { printed: false, printError: describeExit(code) };
      } catch (e) {
        logger.warn('windows_print_spawn_failed', { detail: e instanceof Error ? e.name : 'unknown' });
        return { printed: false, printError: 'windows print could not be started' };
      }
    },
  };
}

function describeExit(code: number): string {
  switch (code) {
    case 2:
      return 'windows printer not found (exit 2)';
    case 3:
      return 'windows print failed (exit 3)';
    case 4:
      return 'windows print could not read the image (exit 4)';
    default:
      return `windows print exit ${code}`;
  }
}

export async function listWindowsPrinters(
  run: PowerShellRunner,
  scriptPath: string,
  timeoutMs: number
): Promise<string[]> {
  const result = await run([...POWERSHELL_BASE_ARGS, scriptPath, '-ListPrinters'], timeoutMs);
  const payload = lastJsonLine(result.stdout);
  const raw = payload?.printers;
  if (!Array.isArray(raw)) return [];
  return raw.filter((p): p is string => typeof p === 'string');
}
