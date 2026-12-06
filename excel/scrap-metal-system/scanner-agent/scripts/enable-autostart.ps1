<#
.SYNOPSIS
  ログオン時タスク RecycleNaviScanner を有効にし、PC を起動してログオンするだけで代理が立ち上がるようにする。

.DESCRIPTION
  enable-autostart.cmd から管理者権限で呼ばれる。
  install-windows.ps1 を -Start なしで実行すると、タスクは「登録だけ・無効」になる。
  その状態を Enable-ScheduledTask で直す。タスクの中身（node.exe・dist\main.js・作業フォルダ）は
  この設置先と一致するときだけ触る。別方式（サービス）が居る場合は何もしない。
  Windows の自動ログオン（パスワードを保存する設定）はここでは触らない。
#>
$ErrorActionPreference = 'Stop'
$TaskName = 'RecycleNaviScanner'
$InstallDir = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$entry = Join-Path $InstallDir 'dist\main.js'
$nodeExe = 'C:\Program Files\nodejs\node.exe'

function Finish([string]$text, [int]$code) {
  Write-Host $text
  Write-Host ''
  Read-Host 'Enter キーで閉じます'
  exit $code
}

$id = [Security.Principal.WindowsIdentity]::GetCurrent()
if (-not (New-Object Security.Principal.WindowsPrincipal($id)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Finish '管理者権限がありません。enable-autostart.cmd をダブルクリックし直してください。' 2
}

if ($null -ne (Get-Service -Name $TaskName -ErrorAction SilentlyContinue)) {
  Finish "サービス版 $TaskName が登録されています。二重起動を避けるため何もしません。" 3
}
$task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($null -eq $task) { Finish "ログオン時タスク $TaskName が見つかりません。手で起動していた場合は install-windows.ps1 -Mode logon -User <ユーザー> -Start が必要です。" 4 }

$actions = @($task.Actions)
# 旧い登録（node.exe 直接・黒い窓）と非表示の登録（powershell 非表示／conhost --headless・hide-agent-window.ps1 / install-windows.ps1）を認める。
$psExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$psArgs = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command "& ''' + $nodeExe + ''' ''' + $entry + '''; exit $LASTEXITCODE"'
$conhost = Join-Path $env:SystemRoot 'System32\conhost.exe'
$directMatch = $actions.Count -eq 1 -and $actions[0].Execute -eq $nodeExe -and $actions[0].Arguments.Trim().Trim('"') -eq $entry
$hiddenMatch = $actions.Count -eq 1 -and (
  ($actions[0].Execute -ieq $psExe -and $actions[0].Arguments.Trim() -eq $psArgs) -or
  ($actions[0].Execute -ieq $conhost -and $actions[0].Arguments.Trim() -eq ('--headless "' + $nodeExe + '" "' + $entry + '"')))
if (-not ($directMatch -or $hiddenMatch) -or
    ($actions[0].WorkingDirectory -and $actions[0].WorkingDirectory -ne $InstallDir)) {
  Finish 'タスクの内容がこの設置先の代理と一致しません。上書きしません。管理者に連絡してください。' 5
}

Write-Host "現在の状態: $($task.State)"
if ($task.State -eq 'Disabled') {
  Enable-ScheduledTask -TaskName $TaskName | Out-Null
  Write-Host 'タスクを有効にしました。'
}
$task = Get-ScheduledTask -TaskName $TaskName
if ($task.State -eq 'Disabled') { Finish '有効化できませんでした。' 6 }

$running = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*dist\main.js*' })
if ($running.Count -eq 0) {
  Start-ScheduledTask -TaskName $TaskName
  Write-Host '代理を起動しました。'
} else {
  Write-Host '代理は既に動いています（起動はしません）。'
}
Finish "完了。次回から、この PC を起動してログオンすると代理が自動で立ち上がります（状態: $((Get-ScheduledTask -TaskName $TaskName).State)）。" 0
