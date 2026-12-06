import { runPowerShell } from './powershell';

/**
 * 旧来のスキャナ代理（共有鍵で動く `RecycleNaviScanner`・計画タスク／サービス）がこの PC で動いているか。
 * 🔴 動いていれば店舗アプリは打印・扫描を始めない —— 2 つが同じ依頼を引き取ると、同じ紙が 2 回出る。
 * 旧来の通路はサーバーの租約を通らないので、ここで止めるしかない（裁定 34）。
 * 判断できない（PowerShell が動かない等）ときは「動いている」と見なす（安全側）。
 */
export type LegacyState = 'none' | 'running' | 'unknown';

const PROBE = [
  "$t = Get-ScheduledTask -TaskName 'RecycleNaviScanner' -ErrorAction SilentlyContinue;",
  "$s = Get-Service -Name 'RecycleNaviScanner' -ErrorAction SilentlyContinue;",
  "if (($t -and $t.State -eq 'Running') -or ($s -and $s.Status -eq 'Running')) { 'running' } else { 'none' }",
].join(' ');

export async function legacyScannerState(platform: string = process.platform,
  ps: typeof runPowerShell = runPowerShell): Promise<LegacyState> {
  if (platform !== 'win32') return 'none';
  try {
    const out = await ps(PROBE);
    return out === 'running' ? 'running' : out === 'none' ? 'none' : 'unknown';
  } catch {
    return 'unknown';
  }
}
