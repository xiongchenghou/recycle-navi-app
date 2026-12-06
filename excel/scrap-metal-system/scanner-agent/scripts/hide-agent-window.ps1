<#
.SYNOPSIS
  ログオン時タスク RecycleNaviScanner の黒い窓を消す（代理を非表示で動かす）。

.DESCRIPTION
  hide-agent-window.cmd から管理者権限で呼ばれる。
  これまでのタスクは node.exe を直接起動していたので、ログオンのたびに黒い窓が開いた。
  窓の中をクリックすると「選択」モードに入って代理が固まり、× を押すと代理が消える
  （2026-10-15 営業中に実際に起きた: 印刷が CLAIMED のまま止まり、Windows を再起動するしかなかった）。
  タスクの起動を「窓を隠した powershell.exe から node.exe を起動」に替える（node は隠れた窓を受け継ぐ）。
  ログオン直後に一瞬だけ窓がちらつくことはあるが、残らない。タスクは代理が動いている間 Running のまま
  （再起動の設定 RestartCount もそのまま効く。終了コードは exit $LASTEXITCODE で渡す）。
  それで起動しなければ `conhost.exe --headless` も試す。
  ⚠️ 2026-10-15 事務所 PC 実測: conhost --headless 単独では 15 秒以内に node が現れず、元へ戻った（原因未特定）。
  ログは従来どおり logs\agent-<日付>.log に出る。

  安全のため:
  ・タスクの中身がこの設置先の代理と一致するときだけ触る
  ・切り替え後 15 秒以内に代理が立ち上がらなければ次の方法を試し、全部だめなら元の起動方法へ戻して起動まで確かめる
  ・失敗したときはタスクの結果コードを画面に出す（次に直す手掛かり）
#>
$ErrorActionPreference = 'Stop'
$TaskName = 'RecycleNaviScanner'
$InstallDir = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$entry = Join-Path $InstallDir 'dist\main.js'
$nodeExe = 'C:\Program Files\nodejs\node.exe'
$psExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$psArgs = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command "& ''' + $nodeExe + ''' ''' + $entry + '''; exit $LASTEXITCODE"'
$conhost = Join-Path $env:SystemRoot 'System32\conhost.exe'
$conhostArgs = '--headless "' + $nodeExe + '" "' + $entry + '"'

function Finish([string]$text, [int]$code) {
  Write-Host $text
  Write-Host ''
  Read-Host 'Enter キーで閉じます'
  exit $code
}

function Get-AgentProcess {
  @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*dist\main.js*' })
}

function Wait-Agent {
  for ($i = 0; $i -lt 15; $i++) {
    Start-Sleep -Seconds 1
    if (@(Get-AgentProcess).Count -ge 1) { return $true }
  }
  return $false
}

# タスクの起動方法を差し替えて、止めて、起動し直す。旧い代理が止まったことを確かめてから起動する
# （止まらないまま次を起動すると、旧い代理を「新しい方式で起動できた」と見誤る）。例外は呼び出し側で受ける。
function Switch-Action($action) {
  Set-ScheduledTask -TaskName $TaskName -Action $action | Out-Null
  Stop-ScheduledTask -TaskName $TaskName
  for ($i = 0; $i -lt 10 -and @(Get-AgentProcess).Count -gt 0; $i++) { Start-Sleep -Seconds 1 }
  if (@(Get-AgentProcess).Count -gt 0) { throw '旧い代理がタスクの停止で止まりませんでした。' }
  Start-ScheduledTask -TaskName $TaskName
}

function Show-TaskResult([string]$label) {
  try {
    $info = Get-ScheduledTaskInfo -TaskName $TaskName
    $state = (Get-ScheduledTask -TaskName $TaskName).State
    Write-Host ("  [$label] タスク状態=$state 結果コード=0x{0:X}" -f $info.LastTaskResult)
  } catch { Write-Host "  [$label] タスクの状態を読めませんでした。" }
}

$id = [Security.Principal.WindowsIdentity]::GetCurrent()
if (-not (New-Object Security.Principal.WindowsPrincipal($id)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Finish '管理者権限がありません。hide-agent-window.cmd をダブルクリックし直してください。' 2
}
if ($null -ne (Get-Service -Name $TaskName -ErrorAction SilentlyContinue)) {
  Finish "サービス版 $TaskName が登録されています。サービスは窓を出さないので、ここでは何もしません。" 3
}
$task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($null -eq $task) { Finish "ログオン時タスク $TaskName が見つかりません。" 4 }

$actions = @($task.Actions)
if ($actions.Count -ne 1 -or ($actions[0].WorkingDirectory -and $actions[0].WorkingDirectory -ne $InstallDir)) {
  Finish 'タスクの内容がこの設置先の代理と一致しません。上書きしません。' 5
}
$old = $actions[0]
$isDirect = $old.Execute -eq $nodeExe -and $old.Arguments.Trim().Trim('"') -eq $entry
$isPs = $old.Execute -ieq $psExe -and $old.Arguments.Trim() -eq $psArgs
$isConhost = $old.Execute -ieq $conhost -and $old.Arguments.Trim() -eq $conhostArgs
if (-not ($isDirect -or $isPs -or $isConhost)) {
  Finish 'タスクの内容がこの設置先の代理と一致しません。上書きしません。' 5
}
if (($isPs -or $isConhost) -and @(Get-AgentProcess).Count -ge 1) {
  Finish '既に非表示で動く設定になっています。何もしませんでした。' 0
}

$direct = New-ScheduledTaskAction -Execute $nodeExe -Argument ('"' + $entry + '"') -WorkingDirectory $InstallDir
$tries = @(
  @{ Label = 'powershell 非表示'; Action = (New-ScheduledTaskAction -Execute $psExe -Argument $psArgs -WorkingDirectory $InstallDir) }
)
if (Test-Path -LiteralPath $conhost) {
  $tries += @{ Label = 'conhost --headless'; Action = (New-ScheduledTaskAction -Execute $conhost -Argument $conhostArgs -WorkingDirectory $InstallDir) }
}

Write-Host '代理をいったん止めて、非表示で起動し直します（数秒間だけ印刷できません）…'
# 🔴 Set の後で Stop／Start が例外を出すと、旧い代理は止まったまま・タスクは未検証の形式で残る。
#    どの失敗でも次の方法か元の起動方法へ進み、最後は起動まで確かめる。
foreach ($t in $tries) {
  Write-Host ('試行: ' + $t.Label)
  try {
    Switch-Action $t.Action
    if (Wait-Agent) {
      Finish ('完了（' + $t.Label + '）。代理は窓を出さずに動いています。次回のログオンからも黒い窓は出ません。') 0
    }
    Write-Host '  15 秒以内に代理が起動しませんでした。'
  } catch {
    Write-Host ('  エラー: ' + $_.Exception.Message)
  }
  Show-TaskResult $t.Label
}

Write-Host '非表示での起動を確認できませんでした。元の起動方法へ戻します…'
try {
  Switch-Action $direct
} catch {
  Write-Host ('  元へ戻す途中でエラー: ' + $_.Exception.Message)
}
if (Wait-Agent) {
  Finish '元に戻しました（黒い窓が出る方式）。代理は動いています。この画面を写真に撮って管理者へ送ってください。' 6
}
Show-TaskResult '元の方式'
Finish '元に戻しましたが代理が起動しません。PC を再起動し、直らなければ管理者に連絡してください。' 8
