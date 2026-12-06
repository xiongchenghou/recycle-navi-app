#requires -Version 5.1
<#
.SYNOPSIS
  伝票の各ページ画像（page-001.jpg …）を、Windows の公式ドライバ経由で 1 つの印刷ジョブとして刷る。
  Node 側（src/print/slipWindows.ts）から呼ばれる。

.DESCRIPTION
  なぜドライバ経由か（2026-10-13 事務所 PC で実測）:
    IPP へ JPEG を直接送ると、プリンタ本体が 300dpi の写真を解いてから刷るので遅い
    （同じテスト画像で 18.2 秒、普通紙＋標準品質を指定しても 14.4 秒）。
    ドライバ経由は PC 側で印刷データを作るので、Chrome で刷るときと同じ速さで出る（大王が実紙で確認）。

  寸法: A4 を「印刷可能領域に合わせて」縮小し、領域の中央へ置く（Chrome が PDF を刷るときの既定と同じ）。
    PX-M791FT のドライバは四辺 約 2.8mm が刷れない。原寸で置くと第 1 区画の朱印の上端（紙端から 1.6mm）が切れる。

  用紙トレイ・品質はドライバの既定のまま（＝Chrome で刷っている紙と同じ設定）。

  契約は print-image.ps1 と同じ:
    * 標準出力の **最後の非空行が1個の JSON オブジェクト**
    * 成功: {"ok":true,"printer":"...","pages":N}
    * 失敗: {"ok":false,"code":N,"message":"..."}

  終了コード:
    0 スプーラへ渡した
    1 想定外（引数の誤りなど・スプーラへ渡す前）
    2 指定のプリンタが見つからない（スプーラへ渡す前）
    3 印刷に失敗（スプーラへ一部渡したかもしれない）
    4 画像を読めない（スプーラへ渡す前）

  ⚠️ PrinterName は必須。Windows の既定プリンタへは落とさない —— 既定を誰かが変えると
     伝票が別の機械（Brother など）から出てしまうため。
#>
[CmdletBinding()]
param(
  [string]$ImageDir,
  [string]$PrinterName = ''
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
  Fail 1 "System.Drawing could not be loaded: $($_.Exception.Message)"
}

if ([string]::IsNullOrWhiteSpace($PrinterName)) { Fail 1 '-PrinterName is required' }
if ([string]::IsNullOrWhiteSpace($ImageDir) -or -not (Test-Path -LiteralPath $ImageDir)) { Fail 4 'image directory not found' }

$files = @(Get-ChildItem -LiteralPath $ImageDir -Filter 'page-*.jpg' | Sort-Object Name)
if ($files.Count -lt 1) { Fail 4 'no page images' }

$images = New-Object System.Collections.ArrayList
try {
  foreach ($f in $files) { [void]$images.Add([System.Drawing.Image]::FromFile($f.FullName)) }
} catch {
  foreach ($i in $images) { $i.Dispose() }
  Fail 4 "image could not be loaded: $($_.Exception.Message)"
}

try {
  $doc = New-Object System.Drawing.Printing.PrintDocument
  # 「印刷中」の小窓（取消ボタン付き）を出さない。既定の PrintControllerWithStatusDialog は
  # 対話ログオンで動く代理だと事務所 PC の画面に出て、押されると紙が出ないまま戻ってくる。
  $doc.PrintController = New-Object System.Drawing.Printing.StandardPrintController
  $doc.PrinterSettings.PrinterName = $PrinterName
  if (-not $doc.PrinterSettings.IsValid) { Fail 2 "printer not found: $PrinterName" }
  $doc.DocumentName = 'recycle-navi slip'
  $doc.DefaultPageSettings.Color = $true
  $doc.DefaultPageSettings.Landscape = $false
  foreach ($size in $doc.PrinterSettings.PaperSizes) {
    if ($size.Kind -eq [System.Drawing.Printing.PaperKind]::A4) {
      $doc.DefaultPageSettings.PaperSize = $size
      break
    }
  }
  # 原点＝刷れる領域の左上（ハードマージン）。そこから領域の中央へ置く。
  $doc.OriginAtMargins = $false

  $script:next = 0
  $handler = {
    param($sender, $e)
    $img = $images[$script:next]
    $area = $e.PageSettings.PrintableArea
    $e.Graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    # 画像の物理寸法（1/100 inch）。JFIF の密度（300dpi）から求める。
    $iw = $img.Width / $img.HorizontalResolution * 100
    $ih = $img.Height / $img.VerticalResolution * 100
    $scale = [Math]::Min(1.0, [Math]::Min($area.Width / $iw, $area.Height / $ih))
    $w = [single]($iw * $scale)
    $h = [single]($ih * $scale)
    $x = [single](($area.Width - $w) / 2)
    $y = [single](($area.Height - $h) / 2)
    $e.Graphics.DrawImage($img, $x, $y, $w, $h)
    $script:next++
    $e.HasMorePages = ($script:next -lt $images.Count)
  }
  $doc.add_PrintPage($handler)
  $doc.Print()
  $doc.remove_PrintPage($handler)

  Write-Result @{ ok = $true; printer = $doc.PrinterSettings.PrinterName; pages = $script:next }
  exit 0
} catch {
  Fail 3 "print failed: $($_.Exception.Message)"
} finally {
  foreach ($i in $images) { $i.Dispose() }
}
