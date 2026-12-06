#requires -Version 5.1
<#
  保管用の原画像には触れず、紙に出す A4 彩色 JPEG だけを作る。
  紙面の業務情報は「取込日時」「車号」の2点だけ。顧客名・伝票番号は受け取らない。
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)][string]$Image,
  [Parameter(Mandatory=$true)][string]$Output,
  [Parameter(Mandatory=$true)][string]$CapturedAtUtc,
  [Parameter(Mandatory=$true)][string]$PlateNo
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
  Fail 1 "System.Drawing could not be loaded"
}

if (-not (Test-Path -LiteralPath $Image)) { Fail 2 'source image not found' }

$source = $null
$canvas = $null
$graphics = $null
$labelFont = $null
$valueFont = $null
$brush = $null
$pen = $null
try {
  $source = [System.Drawing.Image]::FromFile($Image)

  # A4 portrait at 300dpi. The print backend scales this one page to the device's printable area.
  $pageWidth = 2480
  $pageHeight = 3508
  $margin = 140
  $headerHeight = 280
  $canvas = New-Object System.Drawing.Bitmap($pageWidth, $pageHeight, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $canvas.SetResolution(300, 300)
  $graphics = [System.Drawing.Graphics]::FromImage($canvas)
  $graphics.Clear([System.Drawing.Color]::White)
  $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $graphics.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::ClearTypeGridFit

  $fontFamily = 'Yu Gothic UI'
  foreach ($candidate in @('Yu Gothic UI', 'Meiryo UI', 'Meiryo', 'MS Gothic')) {
    try {
      $probe = New-Object System.Drawing.Font($candidate, 10)
      $fontFamily = $probe.FontFamily.Name
      $probe.Dispose()
      break
    } catch { }
  }
  $labelFont = New-Object System.Drawing.Font($fontFamily, 34, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
  $valueFont = New-Object System.Drawing.Font($fontFamily, 44, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
  $brush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(25, 35, 50))
  $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(210, 216, 224), 3)

  $captured = [DateTimeOffset]::Parse(
    $CapturedAtUtc,
    [Globalization.CultureInfo]::InvariantCulture,
    [Globalization.DateTimeStyles]::RoundtripKind
  )
  $jst = [TimeZoneInfo]::ConvertTimeBySystemTimeZoneId($captured, 'Tokyo Standard Time')
  $capturedText = $jst.ToString('yyyy/MM/dd HH:mm:ss') + ' JST'
  $safePlate = [Regex]::Replace($PlateNo, '[\r\n\t\x00-\x1f\x7f]', ' ').Trim()
  if ([string]::IsNullOrWhiteSpace($safePlate)) { $safePlate = '未入力' }

  $left = $margin
  $rightColumn = 1320
  $graphics.DrawString('取込日時', $labelFont, $brush, $left, 100)
  $graphics.DrawString($capturedText, $valueFont, $brush, $left, 150)
  $graphics.DrawString('車号', $labelFont, $brush, $rightColumn, 100)
  $graphics.DrawString($safePlate, $valueFont, $brush, $rightColumn, 150)
  $graphics.DrawLine($pen, $margin, $headerHeight, $pageWidth - $margin, $headerHeight)

  $imageTop = $headerHeight + 90
  $availableWidth = $pageWidth - (2 * $margin)
  $availableHeight = $pageHeight - $imageTop - $margin
  $scale = [Math]::Min($availableWidth / $source.Width, $availableHeight / $source.Height)
  $drawWidth = [int]($source.Width * $scale)
  $drawHeight = [int]($source.Height * $scale)
  $drawX = $margin + [int](($availableWidth - $drawWidth) / 2)
  $drawY = $imageTop + [int](($availableHeight - $drawHeight) / 2)
  $graphics.DrawImage($source, $drawX, $drawY, $drawWidth, $drawHeight)

  $parent = [IO.Path]::GetDirectoryName($Output)
  if (-not [string]::IsNullOrWhiteSpace($parent)) {
    [IO.Directory]::CreateDirectory($parent) | Out-Null
  }
  $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() |
    Where-Object { $_.MimeType -eq 'image/jpeg' } |
    Select-Object -First 1
  if ($null -eq $codec) { Fail 3 'JPEG encoder not found' }
  $parameters = New-Object System.Drawing.Imaging.EncoderParameters(1)
  $parameters.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter(
    [System.Drawing.Imaging.Encoder]::Quality,
    [long]92
  )
  $canvas.Save($Output, $codec, $parameters)
  $parameters.Dispose()

  Write-Result @{ ok = $true; width = $pageWidth; height = $pageHeight }
  exit 0
} catch {
  Fail 4 'copy image could not be composed'
} finally {
  if ($pen) { $pen.Dispose() }
  if ($brush) { $brush.Dispose() }
  if ($valueFont) { $valueFont.Dispose() }
  if ($labelFont) { $labelFont.Dispose() }
  if ($graphics) { $graphics.Dispose() }
  if ($canvas) { $canvas.Dispose() }
  if ($source) { $source.Dispose() }
}
