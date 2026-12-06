#requires -Version 5.1
<#
.SYNOPSIS
  画像を A4 に1枚印刷する。Node 側（src/print/windowsPrint.ts）から呼ばれる。

.DESCRIPTION
  契約は wia-scan.ps1 と同じ:
    * 標準出力の **最後の非空行が1個の JSON オブジェクト**
    * 成功: {"ok":true,"printer":"...","pages":1}
    * 失敗: {"ok":false,"code":N,"message":"..."}

  終了コード:
    0 成功
    1 想定外
    2 指定のプリンタが見つからない
    3 印刷に失敗（用紙切れ・オフライン等）
    4 画像を読めない
    5 指定した色モードを機器が受け付けない

  なぜ System.Drawing.Printing.PrintDocument か:
    * `Start-Process -Verb Print` … PDF ハンドラの登録に依存し、GUI を起こす。
      事務所の人が Excel を触っている最中に前面を奪いうるし、完了も分からない
    * `rundll32 shimgvw.dll,ImageView_PrintTo` … Windows 10/11 で壊れている
    * PrintDocument … 完全に無人で動き、成功すれば戻り、失敗すれば例外を出す

  ⚠️ `pwsh`(PowerShell 7) ではなく `powershell.exe`(5.1) から呼ぶこと。
     System.Drawing が同梱なのは 5.1 のほう。
#>
[CmdletBinding()]
param(
  [string]$Image,
  [string]$PrinterName = '',
  # 'color' か 'monochrome'。既定 color（大王の裁定 2026-09-05・控えの紙は単独で
  # 監査に見られるので、証件の色そのものが真偽の手掛かりになる）。
  # プリンタがカラー非対応なら PageSettings.Color の指定はドライバ側で無視される。
  [string]$ColorMode = 'color',
  [switch]$ListPrinters,
  [switch]$ProbeConfiguration
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch { }

function Write-Result($obj) {
  Write-Output ($obj | ConvertTo-Json -Compress -Depth 4)
}

function Fail($code, $message) {
  Write-Result @{ ok = $false; code = $code; message = "$message" }
  exit $code
}

try {
  Add-Type -AssemblyName System.Drawing
} catch {
  Fail 1 "System.Drawing を読み込めません: $($_.Exception.Message)"
}

if ($ListPrinters) {
  $names = @()
  foreach ($n in [System.Drawing.Printing.PrinterSettings]::InstalledPrinters) { $names += "$n" }
  $default = ''
  try { $default = (New-Object System.Drawing.Printing.PrintDocument).PrinterSettings.PrinterName } catch { }
  Write-Result @{ ok = $true; printers = $names; default = $default }
  exit 0
}

if ($ProbeConfiguration) {
  try {
    $probe = New-Object System.Drawing.Printing.PrintDocument
    if (-not [string]::IsNullOrWhiteSpace($PrinterName)) {
      $probe.PrinterSettings.PrinterName = $PrinterName
    }
    if (-not $probe.PrinterSettings.IsValid) { Fail 2 'printer not found' }
    $probe.DefaultPageSettings.Color = ($ColorMode -ne 'monochrome')
    $supported = $probe.PrinterSettings.SupportsColor
    if ($ColorMode -eq 'color' -and -not $supported) { Fail 5 'color printing is not supported' }
    Write-Result @{ ok = $true; color = $probe.DefaultPageSettings.Color; supportsColor = $supported }
    exit 0
  } catch {
    Fail 3 "printer configuration check failed: $($_.Exception.Message)"
  }
}

if ([string]::IsNullOrWhiteSpace($Image)) { Fail 1 '-Image is required' }
if (-not (Test-Path -LiteralPath $Image)) { Fail 4 'image file not found' }

try {
  $img = [System.Drawing.Image]::FromFile($Image)
} catch {
  Fail 4 "image could not be loaded: $($_.Exception.Message)"
}

try {
  $doc = New-Object System.Drawing.Printing.PrintDocument
  # 「印刷中」の小窓（取消ボタン付き）を出さない。既定の PrintControllerWithStatusDialog は
  # 対話ログオンで動く代理だと事務所 PC の画面に出て、押されると紙が出ないまま戻ってくる。
  $doc.PrintController = New-Object System.Drawing.Printing.StandardPrintController
  if (-not [string]::IsNullOrWhiteSpace($PrinterName)) {
    $doc.PrinterSettings.PrinterName = $PrinterName
    if (-not $doc.PrinterSettings.IsValid) { Fail 2 "printer not found: $PrinterName" }
  }
  $doc.DocumentName = 'recycle-navi license copy'
  $doc.DefaultPageSettings.Color = ($ColorMode -ne 'monochrome')

  # A4 を明示する。既定が Letter の環境で「上下が切れる」を防ぐ。
  foreach ($size in $doc.PrinterSettings.PaperSizes) {
    if ($size.Kind -eq [System.Drawing.Printing.PaperKind]::A4) {
      $doc.DefaultPageSettings.PaperSize = $size
      break
    }
  }

  $printed = 0
  $handler = {
    param($sender, $e)
    $bounds = $e.MarginBounds
    $scale = [Math]::Min($bounds.Width / $img.Width, $bounds.Height / $img.Height)
    $w = [int]($img.Width * $scale)
    $h = [int]($img.Height * $scale)
    $x = $bounds.Left + [int](($bounds.Width - $w) / 2)
    $y = $bounds.Top + [int](($bounds.Height - $h) / 2)
    $e.Graphics.DrawImage($img, $x, $y, $w, $h)
    $e.HasMorePages = $false
    $script:printed = 1
  }
  $doc.add_PrintPage($handler)
  $doc.Print()
  $doc.remove_PrintPage($handler)

  # ⚠️ color / supportsColor を返すのは診断のため。**紙が本当に彩色で出たかは
  #    どの経路からも分からない**（スプーラは色を報告しない）ので、せめて
  #    「こちらが何を要求し、機器が何を申告したか」を残す。
  #    supportsColor=false なら、紙が灰色なのは設定ミスではなく機器の限界だと分かる。
  Write-Result @{
    ok = $true
    printer = $doc.PrinterSettings.PrinterName
    pages = 1
    color = $doc.DefaultPageSettings.Color
    supportsColor = $doc.PrinterSettings.SupportsColor
  }
  exit 0
} catch {
  Fail 3 "print failed: $($_.Exception.Message)"
} finally {
  if ($img) { $img.Dispose() }
}
