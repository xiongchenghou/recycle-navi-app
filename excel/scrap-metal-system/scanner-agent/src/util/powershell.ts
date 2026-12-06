import { spawn } from 'node:child_process';

/**
 * PowerShell の呼び出し。`.ps1` との契約は
 * **「標準出力の最後の非空行が1個の JSON オブジェクト」**。
 * バナー・進捗・符号化ノイズが混ざっても壊れない唯一の形。
 *
 * ⚠️ `pwsh` ではなく `powershell.exe`（Windows PowerShell 5.1）を呼ぶ。
 * `System.Drawing` が同梱なのは 5.1 のほうで、PowerShell 7 は別途 System.Drawing.Common が要る。
 */

export interface PowerShellResult {
  stdout: string;
  stderr: string;
  code: number;
  timedOut: boolean;
}

export type PowerShellRunner = (args: string[], timeoutMs: number) => Promise<PowerShellResult>;

export const POWERSHELL_BASE_ARGS = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File'];

/** 標準出力の最後の非空行を JSON として読む。読めなければ undefined。 */
export function lastJsonLine(stdout: string): Record<string, unknown> | undefined {
  const lines = stdout.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = (lines[i] ?? '').trim();
    if (line === '') continue;
    try {
      const parsed: unknown = JSON.parse(line);
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      /* JSON でない最後の行 = 契約違反。undefined を返す */
    }
    return undefined;
  }
  return undefined;
}

export function createPowerShellRunner(exe = 'powershell.exe'): PowerShellRunner {
  return (args, timeoutMs) =>
    new Promise<PowerShellResult>((resolve) => {
      const child = spawn(exe, args, { windowsHide: true });
      let stdout = '';
      let stderr = '';
      let timedOut = false;

      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (d: string) => {
        stdout += d;
      });
      child.stderr.on('data', (d: string) => {
        stderr += d;
      });

      const timer = setTimeout(() => {
        timedOut = true;
        // ⚠️ signal だけでは足りない。WIA の COM 呼び出しで固まった powershell.exe は
        // SIGTERM を受け取らないことがある。プロセスツリーごと落とす。
        child.kill();
        if (typeof child.pid === 'number' && process.platform === 'win32') {
          const reaper = spawn('taskkill', ['/T', '/F', '/PID', String(child.pid)], { windowsHide: true });
          // ⚠️ 'error' を拾わないと、taskkill.exe が見つからない環境（PATH が絞られた
          //    サービス実行時など）で **プロセス全体を落とす未捕捉例外**になる。
          //    掃除に失敗しても、本体は timedOut として正しく返るべき。
          reaper.on('error', () => {});
        }
      }, timeoutMs);

      child.on('error', (e: Error) => {
        clearTimeout(timer);
        resolve({ stdout, stderr: `${stderr}\n${e.message}`, code: 127, timedOut });
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({ stdout, stderr, code: code ?? 1, timedOut });
      });
    });
}
