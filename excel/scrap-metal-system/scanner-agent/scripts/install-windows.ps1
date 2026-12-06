#requires -Version 5.1
<#
.SYNOPSIS
  スキャン代理を Windows に常駐登録する。

.DESCRIPTION
  ⚠️ **モードは推測しない。** 探測（npm.cmd run probe）の結果で決まる:

    -Mode service … eSCL 経路。NSSM の Windows サービス（LocalSystem・明示 -Start の時だけ自動開始）。
                    LAN への HTTP しか使わないので利用者のログオンが要らない。
    -Mode logon   … WIA 経路。ログオン時に走るタスクスケジューラ登録。
                    **Epson Scan 2 で登録したネットワークスキャナーは利用者ごとの登録**で、
                    Session 0（サービス）からは通常見えない（R2）。
                    どうしてもサービスにしたい場合は NSSM の ObjectName に
                    その利用者のアカウントを設定する。

.EXAMPLE
  .\install-windows.ps1 -Mode service
  .\install-windows.ps1 -Mode logon -User OFFICE\eigyo
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('service', 'logon')]
  [string]$Mode,

  [string]$ServiceName = 'RecycleNaviScanner',
  [string]$InstallDir = '',
  [string]$NodeExe = 'C:\Program Files\nodejs\node.exe',
  [string]$User = $env:USERNAME,

  # 明示指定時だけ常駐を有効化して開始。暂停中の導入で本番 poll を始めない。
  [switch]$Start
)

$ErrorActionPreference = 'Stop'

function Assert-Admin {
  $id = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($id)
  if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw '管理者として実行してください（PowerShell を「管理者として実行」で開き直す）。'
  }
}

Assert-Admin
# ⚠️ PowerShell 5.1 では param の既定値の中で $PSScriptRoot が空になる（2026-10-13 事務所 PC 実測:
#    「Split-Path : Cannot bind argument to parameter 'Path' because it is an empty string」で登録が止まった）。
#    設置先の既定は本体で求める（scripts\ の 1 つ上）。
if ([string]::IsNullOrWhiteSpace($InstallDir)) { $InstallDir = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path) }
$InstallDir = (Resolve-Path -LiteralPath $InstallDir).Path

$entry = Join-Path $InstallDir 'dist\main.js'
$envFile = Join-Path $InstallDir '.env'
$logDir = Join-Path $InstallDir 'logs'
# 窓を隠した powershell から node を起動する（node は隠れた窓を受け継ぐ）。conhost --headless は事務所 PC で起動しなかった（2026-10-15）。
$psExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$hiddenArgs = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command "& ''' + $NodeExe + ''' ''' + $entry + '''; exit $LASTEXITCODE"'
$conhost = Join-Path $env:SystemRoot 'System32\conhost.exe'
$conhostArgs = '--headless "' + $NodeExe + '" "' + $entry + '"'

Write-Host "インストール先 : $InstallDir"
Write-Host "エントリ       : $entry"
Write-Host "モード         : $Mode"
Write-Host ''

if (-not (Test-Path -LiteralPath $NodeExe)) { throw "node.exe が見つかりません: $NodeExe" }
# ⚠️ 単引用符。二重引用符の中では ` がエスケープ文字になり、コマンド名が壊れて表示される。
if (-not (Test-Path -LiteralPath $entry)) { throw 'dist\main.js がありません。先に `npm.cmd ci` → `npm.cmd run build` を実行してください。' }
if (-not (Test-Path -LiteralPath $envFile)) { throw '.env がありません。.env.example をコピーして作成してください。' }
Write-Host '旧版からの更新: 事務所の .env には AGENT_ENVIRONMENT=production と OFFICE_WINDOWS_HOSTNAME が必須です。共有鍵・設定値は表示しません。'
# ローカルの設定確認を先に行う。旧登録の自動起動・ACLにはまだ触らない。
& $NodeExe (Join-Path $InstallDir 'dist\configCheck.js') $envFile
if ($LASTEXITCODE -ne 0) { throw '新しい .env の設定確認が通りません。旧登録は変更せず、登録・起動もしません。環境キーを追加して再確認してください。' }
$existingService = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
$existingTask = Get-ScheduledTask -TaskName $ServiceName -ErrorAction SilentlyContinue
if (($Mode -eq 'service' -and $null -ne $existingTask) -or
    ($Mode -eq 'logon' -and $null -ne $existingService)) {
  throw '同名の別方式が登録されています。旧登録を確認・停止・控えてから一方式だけ残してください。'
}
if (($null -ne $existingService -and $existingService.Status -ne 'Stopped') -or
    ($null -ne $existingTask -and $existingTask.State -eq 'Running')) {
  throw '旧代理がまだ動いています。進行中の受付・印刷がないことを確認して旧代理だけ停止してください。'
}
if ($null -ne $existingTask) {
  $oldAction = @($existingTask.Actions)
  # 旧い登録（node.exe 直接・黒い窓）と、非表示の登録（powershell 非表示／conhost --headless・hide-agent-window.ps1）を同じ代理と見なす。
  $directMatch = $oldAction.Count -eq 1 -and $oldAction[0].Execute -eq $NodeExe -and $oldAction[0].Arguments.Trim().Trim('"') -eq $entry
  $hiddenMatch = $oldAction.Count -eq 1 -and (
    ($oldAction[0].Execute -ieq $psExe -and $oldAction[0].Arguments.Trim() -eq $hiddenArgs) -or
    ($oldAction[0].Execute -ieq $conhost -and $oldAction[0].Arguments.Trim() -eq $conhostArgs))
  if (-not ($directMatch -or $hiddenMatch) -or
      ($oldAction[0].WorkingDirectory -and $oldAction[0].WorkingDirectory -ne $InstallDir)) {
    throw '同名タスクのnode.exe／実際の設置先が一致しません。上書きしません。'
  }
  Disable-ScheduledTask -TaskName $ServiceName | Out-Null
}

# 所有者の確認は ACL や登録を変える前に完了させる。
if ($Mode -eq 'service') {
  $nssm = Get-Command nssm.exe -ErrorAction SilentlyContinue
  if ($null -eq $nssm) { throw 'nssm.exe が PATH にありません。https://nssm.cc/ から入れて PATH を通してください。' }
  if ($null -ne $existingService) {
    $application = & $nssm.Source get $ServiceName Application
    if ($LASTEXITCODE -ne 0 -or $application.Trim() -ne $NodeExe) { throw '既存サービスのnode.exeが一致しません。上書きしません。' }
    $directory = & $nssm.Source get $ServiceName AppDirectory
    if ($LASTEXITCODE -ne 0 -or $directory.Trim() -ne $InstallDir) { throw '既存サービスの設置先が一致しません。上書きしません。' }
    $parameters = & $nssm.Source get $ServiceName AppParameters
    if ($LASTEXITCODE -ne 0 -or $parameters.Trim().Trim('"') -notin @('dist\main.js', $entry)) {
      throw '既存サービスはスキャン代理と確認できません。上書きしません。'
    }
    # 途中で ACL／NSSM 設定が失敗しても、再起動で本番が勝手に始まらない。
    Set-Service -Name $ServiceName -StartupType Manual
  }
}
# 検証だけ。共有鍵を表示せず、本番への接続も行わない。
# owned の旧自動開始は先に無効化済み。ここで失敗しても再ログオンで起動しない。
& $NodeExe (Join-Path $InstallDir 'dist\configCheck.js') $envFile
if ($LASTEXITCODE -ne 0) { throw '.env の設定確認に失敗しました。登録・起動は行いません。旧代理の自動開始も停止したままです。' }
New-Item -ItemType Directory -Force -Path $logDir | Out-Null

# ── 鍵の保護 ───────────────────────────────────────────────────────────────
# .env には共有鍵が入る。継承と古い明示 ACE の双方を除き、許可先を正確に設定する。
# 🔴 「実際に動かす人」はモードで違う:
#    service モードは LocalSystem（= SYSTEM）が読む。
#    logon モードはタスクの実行ユーザー $User が読む —— ここを $env:USERNAME のままにすると、
#    管理者が別アカウントで導入した場合に**代理が自分の .env を読めず、起動即終了**する。
$envReader = if ($Mode -eq 'logon') { $User } else { $env:USERNAME }
Write-Host ".env の権限を絞ります（読み手: $envReader）…"
$acl = New-Object System.Security.AccessControl.FileSecurity
$acl.SetAccessRuleProtection($true, $false)
$acl.SetOwner([Security.Principal.WindowsIdentity]::GetCurrent().User)
$systemSid = New-Object Security.Principal.SecurityIdentifier('S-1-5-18')
$adminSid = New-Object Security.Principal.SecurityIdentifier('S-1-5-32-544')
$reader = New-Object Security.Principal.NTAccount($envReader)
$readerSid = $reader.Translate([Security.Principal.SecurityIdentifier])
$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
  $systemSid, [Security.AccessControl.FileSystemRights]::Read, [Security.AccessControl.AccessControlType]::Allow))
$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
  $adminSid, [Security.AccessControl.FileSystemRights]::FullControl, [Security.AccessControl.AccessControlType]::Allow))
$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
  $readerSid, [Security.AccessControl.FileSystemRights]::Read, [Security.AccessControl.AccessControlType]::Allow))
Set-Acl -LiteralPath $envFile -AclObject $acl

if ($Mode -eq 'service') {
  function Invoke-Nssm {
    param([Parameter(ValueFromRemainingArguments = $true)][string[]]$Arguments)
    & $nssm.Source @Arguments
    if ($LASTEXITCODE -ne 0) { throw 'NSSM の登録・設定に失敗しました。状態を確認してから再実行してください。' }
  }
  if ($null -eq $existingService) {
    # NSSM install の自動開始既定を経由しない。未設定のサービスを manual で原子的に作る。
    New-Service -Name $ServiceName -BinaryPathName ('"' + $nssm.Source + '"') -StartupType Manual | Out-Null
    # NSSM は Application が無いサービスを native と判定し、App 設定を拒否する。
    # 自分で新設した manual サービスにだけ、NSSM の初期パラメーターを登録する。
    $parametersKey = "HKLM:\SYSTEM\CurrentControlSet\Services\$ServiceName\Parameters"
    New-Item -Path $parametersKey -Force | Out-Null
    New-ItemProperty -Path $parametersKey -Name Application -PropertyType ExpandString -Value $NodeExe -Force | Out-Null
    New-ItemProperty -Path $parametersKey -Name AppDirectory -PropertyType ExpandString -Value $InstallDir -Force | Out-Null
    New-ItemProperty -Path $parametersKey -Name AppParameters -PropertyType ExpandString -Value 'dist\main.js' -Force | Out-Null
  }
  Invoke-Nssm set $ServiceName Application $NodeExe
  Invoke-Nssm set $ServiceName AppParameters 'dist\main.js'
  Invoke-Nssm set $ServiceName AppDirectory $InstallDir
  Invoke-Nssm set $ServiceName AppStdout (Join-Path $logDir 'service-out.log')
  Invoke-Nssm set $ServiceName AppStderr (Join-Path $logDir 'service-err.log')
  Invoke-Nssm set $ServiceName AppRotateFiles 1
  Invoke-Nssm set $ServiceName AppRotateBytes 10485760
  Invoke-Nssm set $ServiceName AppExit Default Restart
  Invoke-Nssm set $ServiceName AppRestartDelay 5000
  $startMode = if ($Start) { 'SERVICE_AUTO_START' } else { 'SERVICE_DEMAND_START' }
  Invoke-Nssm set $ServiceName Start $startMode
  Invoke-Nssm set $ServiceName Description 'Recycle Navi スキャン・伝票印刷代理'
  if ($Start) { Invoke-Nssm start $ServiceName }

  Write-Host "登録しました。状態確認: nssm status $ServiceName"
} else {
  Write-Host "ログオン時タスク $ServiceName を登録します…"
  # schtasks /TR だけだと cwd が System32 になり .env を見失う。
  # 🔴 node.exe を直接起動すると、ログオンのたびに黒い窓が開く。窓の中をクリックすると「選択」モードで代理が固まり、
  #    × で代理が消える（2026-10-15 営業中に固まって Windows 再起動になった）。窓を隠した powershell から起動する。
  $action = New-ScheduledTaskAction -Execute $psExe -Argument $hiddenArgs -WorkingDirectory $InstallDir
  $trigger = New-ScheduledTaskTrigger -AtLogOn -User $User
  $principal = New-ScheduledTaskPrincipal -UserId $User -LogonType Interactive -RunLevel Highest
  $settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
  $task = New-ScheduledTask -Action $action -Trigger $trigger -Principal $principal -Settings $settings
  $task.Settings.Enabled = [bool]$Start
  Register-ScheduledTask -TaskName $ServiceName -InputObject $task -Force | Out-Null
  if ($Start) { Start-ScheduledTask -TaskName $ServiceName }

  Write-Host "登録しました。状態確認: schtasks /Query /TN $ServiceName"
  Write-Host '⚠️ このモードは「その利用者がログオンしている間だけ」動きます。'
}
if (-not $Start) {
  Write-Host 'まだ起動／自動開始していません。大王の暂停解除後だけ -Start を付けて同じ登録を再実行してください。'
}

Write-Host ''
Write-Host "ログ: $logDir\agent-<日付>.log"
