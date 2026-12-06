import { execFile } from 'node:child_process';

/**
 * PowerShell を 1 回だけ起こして結果の標準出力を返す。🔴 秘密は引数に載せない（タスクマネージャーに見える）——
 * 環境変数で渡す。-NoProfile で本人のプロファイルを読まない。
 */
export function runPowerShell(script: string, env: Record<string, string> = {}, timeoutMs = 20_000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { env: { ...process.env, ...env }, timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024 },
      (err, stdout) => {
        if (err) reject(new Error('PowerShell の実行に失敗しました'));
        else resolve(stdout.trim());
      });
  });
}
