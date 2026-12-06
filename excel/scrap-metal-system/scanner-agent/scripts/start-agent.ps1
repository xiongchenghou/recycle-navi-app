<#
.SYNOPSIS
  印刷・スキャン代理を今すぐ起動する（デスクトップからダブルクリック用）。

.DESCRIPTION
  start-agent.cmd から呼ばれる。コマンドはすべてこの中に書いてあり、手で打つ必要はない。
  ・既に動いていれば何もしない（本番に同時に動かせる代理は 1 つだけ）
  ・サービス版が登録されている場合は触らない（別方式を重ねない）
  ・それ以外は、この scanner-agent の dist\main.js を非表示で起動する（ログは logs\ に出る）
  黒い窓は出ない。窓を開いて中をクリックして代理を固めてしまう事故が起きない。
#>
$ErrorActionPreference = 'Stop'
$TaskName = 'RecycleNaviScanner'
$InstallDir = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$entry = Join-Path $InstallDir 'dist\main.js'
$nodeExe = 'C:\Program Files\nodejs\node.exe'

function Test-Admin {
  $id = [Security.Principal.WindowsIdentity]::GetCurrent()
  (New-Object Security.Principal.WindowsPrincipal($id)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Get-AgentProcess {
  # この設置先の代理だけを数える（他の node.exe は触らない）
  @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
    Where-Object { $_.CommandLine -like '*dist\main.js*' })
}

function Test-AgentRunning {
  # ログオン時タスクが管理者権限（RunLevel Highest）で動いていると、非管理者の PowerShell からは
  # そのプロセスの CommandLine が読めず、プロセス列挙だけでは「動いていない」と誤判定する。
  # タスクの State は権限に関係なく読めるので併用する。
  if (@(Get-AgentProcess).Count -gt 0) { return $true }
  $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  return ($null -ne $task -and $task.State -eq 'Running')
}

function Get-UnreadableNode {
  # CommandLine が読めない node.exe（= 権限が上のプロセス）。代理かどうか判定できない。
  @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { -not $_.CommandLine })
}

function Stop-WithMessage([string]$text, [int]$code) {
  Write-Host $text
  Write-Host ''
  Read-Host 'Enter キーで閉じます'
  exit $code
}

Write-Host "設置先: $InstallDir"
if (-not (Test-Path -LiteralPath $entry)) { Stop-WithMessage "dist\main.js がありません。管理者に連絡してください。（$entry）" 2 }
if (-not (Test-Path -LiteralPath (Join-Path $InstallDir '.env'))) { Stop-WithMessage '.env がありません。管理者に連絡してください。' 2 }
if (-not (Test-Path -LiteralPath $nodeExe)) { Stop-WithMessage "node.exe がありません: $nodeExe" 2 }

if (Test-AgentRunning) { Stop-WithMessage '代理は既に動いています。何もしませんでした。' 0 }
if (-not (Test-Admin) -and @(Get-UnreadableNode).Count -gt 0) {
  Stop-WithMessage '権限が上の node.exe が動いており、代理かどうか判定できません。二重起動を避けるため起動しません。start-agent.cmd を右クリック →「管理者として実行」でもう一度試してください。' 6
}

$svc = Get-Service -Name $TaskName -ErrorAction SilentlyContinue
if ($null -ne $svc) { Stop-WithMessage "サービス版 $TaskName が登録されています（状態: $($svc.Status)）。二重起動を避けるため、ここでは起動しません。管理者に連絡してください。" 3 }

Start-Process -FilePath $nodeExe -ArgumentList ('"' + $entry + '"') -WorkingDirectory $InstallDir -WindowStyle Hidden
Write-Host '起動しました。確認しています…'
Start-Sleep -Seconds 8

$after = @(Get-AgentProcess)
if ($after.Count -eq 1 -or ($after.Count -eq 0 -and (Test-AgentRunning))) {
  Stop-WithMessage '代理が動いています。このウィンドウは閉じて構いません。' 0
} elseif ($after.Count -gt 1) {
  Stop-WithMessage "代理が $($after.Count) 個動いています。二重起動です。管理者に連絡してください。" 4
} else {
  $logDir = Join-Path $InstallDir 'logs'
  Stop-WithMessage "代理のプロセスを確認できませんでした。管理者権限で動いている代理は、この画面から見えないことがあります。まず画面の「スキャナー オンライン」が緑か確認してください。緑なら問題ありません。赤のままなら、ログを確認してください: $logDir" 5
}
