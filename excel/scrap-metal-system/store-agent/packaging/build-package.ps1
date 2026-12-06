#requires -Version 5.1
<#
.SYNOPSIS
  店舗アプリの安装包を組む（Windows で走らせる・CI の store-agent-windows が使う）。
.DESCRIPTION
  1. store-agent と scanner-agent を npm ci → build（scanner-agent の画像処理は Windows 用の原生部品が要るので Windows で組む）
  2. build\stage に node.exe（この機械の Node 22）・両方の dist・scanner-agent の本番依存・起動用 vbs を並べる
  3. Inno Setup（iscc.exe）があれば安装包 build\RecycleNavi-StoreApp-<版>.exe を作る
  🔴 鍵・.env・社内の値は 1 つも入れない（登録はサインイン後に本機の画面で 6 桁を打つ）。
#>
[CmdletBinding()]
param([string]$Iscc = '')
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$storeDir = Split-Path -Parent $here
$scannerDir = Join-Path (Split-Path -Parent $storeDir) 'scanner-agent'
$build = Join-Path $storeDir 'build'
$stage = Join-Path $build 'stage'
if (Test-Path $build) { Remove-Item -Recurse -Force $build }
New-Item -ItemType Directory -Force -Path $stage | Out-Null

function Invoke-Npm([string]$dir, [string[]]$npmArgs) {
  Push-Location $dir
  try { & npm.cmd @npmArgs; if ($LASTEXITCODE -ne 0) { throw "npm $($npmArgs -join ' ') が失敗しました（$dir）" } }
  finally { Pop-Location }
}

Invoke-Npm $storeDir @('ci')
Invoke-Npm $storeDir @('run', 'build')
Invoke-Npm $scannerDir @('ci')
Invoke-Npm $scannerDir @('run', 'build')

# node.exe はこの機械の物（CI は actions/setup-node の公式 Node 22）
$nodeExe = (Get-Command node.exe).Source
New-Item -ItemType Directory -Force -Path (Join-Path $stage 'node') | Out-Null
Copy-Item $nodeExe (Join-Path $stage 'node\node.exe')

$sa = Join-Path $stage 'store-agent'
New-Item -ItemType Directory -Force -Path $sa | Out-Null
Copy-Item -Recurse (Join-Path $storeDir 'dist') (Join-Path $sa 'dist')
Copy-Item (Join-Path $storeDir 'package.json') $sa

$sc = Join-Path $stage 'scanner-agent'
New-Item -ItemType Directory -Force -Path $sc | Out-Null
Copy-Item -Recurse (Join-Path $scannerDir 'dist') (Join-Path $sc 'dist')
Copy-Item -Recurse (Join-Path $scannerDir 'scripts') (Join-Path $sc 'scripts')
Copy-Item (Join-Path $scannerDir 'package.json') $sc
Copy-Item (Join-Path $scannerDir 'package-lock.json') $sc
Invoke-Npm $sc @('ci', '--omit=dev', '--ignore-scripts=false')

Copy-Item (Join-Path $here 'start-store-app.vbs') $stage
Copy-Item (Join-Path $here 'stop-store-app.ps1') $stage

# 鍵・.env を巻き込んでいないこと（巻き込めば全店へ配ってしまう）
$leaks = Get-ChildItem -Recurse -File $stage | Where-Object { $_.Name -eq '.env' -or $_.Name -eq 'terminal.key' }
if ($leaks) { throw "安装包に入れてはいけない物があります: $($leaks.FullName -join ', ')" }

# 🔴 -Encoding UTF8 必須：Windows PowerShell 5.1 は BOM なし UTF-8 を OS の ANSI コードページで読む。
#    日本語・中国語 Windows（CP932/CP936）では package.json の説明文で JSON が壊れる（2026-12-06 事務 PC の自前 runner で実測）。
$version = (Get-Content (Join-Path $storeDir 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
if ([string]::IsNullOrWhiteSpace($Iscc)) {
  $cmd = Get-Command iscc.exe -ErrorAction SilentlyContinue
  if ($cmd) { $Iscc = $cmd.Source }
  elseif (Test-Path "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe") { $Iscc = "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe" }
}
if ($Iscc) {
  & $Iscc "/DAppVersion=$version" "/DStageDir=$stage" (Join-Path $here 'StoreApp.iss')
  if ($LASTEXITCODE -ne 0) { throw 'Inno Setup が失敗しました' }
  Write-Host "安装包: $(Join-Path $build "RecycleNavi-StoreApp-$version.exe")"
} else {
  Write-Host "Inno Setup が無いので安装包は作りません。中身は $stage にあります"
}
