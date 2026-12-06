#requires -Version 5.1
<#
.SYNOPSIS
  WIA でスキャンして JPEG を書き出す。Node 側（src/scan/wia.ts）から呼ばれる。

.DESCRIPTION
  契約:
    * 標準出力の **最後の非空行が1個の JSON オブジェクト**。それ以外は全部 stderr へ。
      （PowerShell はバナー・進捗・符号化ノイズを平気で吐くので、この形でしか安定しない）
    * 成功: {"ok":true,"device":"...","deviceId":"...","width":N,"height":N,"bytes":N,"format":"JPEG"}
    * 失敗: {"ok":false,"code":N,"message":"..."}

  終了コード（Node 側の再試行判断に直結する）:
    0 成功
    1 想定外                    → 再試行しない
    2 -DeviceNameMatch に合う機器が無い → 再試行しない（scanner_not_found）
    3 Connect() 失敗（電源断・スリープ）→ 再試行する
    4 Transfer() 失敗（カバー開・紙詰まり・使用中）→ 再試行する
    5 プロパティの設定/読み戻し失敗（領域が効かない）→ 再試行しない（region_not_honored）

  ⚠️ WIA.CommonDialog は絶対に使わない。どのメソッドも UI を出しうるので、
     無人 PC では「誰も見ていないダイアログの前でジョブが固まる」ことになる。

.NOTES
  この PC で複合機が WIA から見えるようにするには、Epson Scan 2 ユーティリティで
  ネットワークスキャナーを登録するか、Windows の設定で WSD デバイスとして追加する。
#>
[CmdletBinding()]
param(
  [string]$Out,
  [string]$DeviceNameMatch = 'EPSON PX-M791FT',
  [string]$DeviceId,
  [int]$Dpi = 300,
  [int]$XPos = 0,
  [int]$YPos = 0,
  [int]$XExtent = 1181,
  [int]$YExtent = 827,
  [switch]$ListDevices,
  [switch]$ProbeConfiguration
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch { }

# WIA のプロパティ ID（wiadef.h）
$WIA_IPS_CUR_INTENT = 6146
$WIA_IPS_XRES       = 6147
$WIA_IPS_YRES       = 6148
$WIA_IPS_XPOS       = 6149
$WIA_IPS_YPOS       = 6150
$WIA_IPS_XEXTENT    = 6151
$WIA_IPS_YEXTENT    = 6152
$WIA_IPA_DATATYPE   = 4103
$WIA_INTENT_COLOR   = 1
$WIA_DATA_COLOR     = 3
$FORMAT_JPEG = '{B96B3CAE-0728-11D3-9D7B-0000F81EF32E}'
$FORMAT_BMP  = '{B96B3CAB-0728-11D3-9D7B-0000F81EF32E}'

function Write-Result($obj) {
  # 最後の非空行としての JSON。Compress しないと複数行になり契約が壊れる。
  Write-Output ($obj | ConvertTo-Json -Compress -Depth 4)
}

function Fail($code, $message) {
  Write-Result @{ ok = $false; code = $code; message = "$message" }
  exit $code
}

# Properties コレクションは数値 ID の文字列添字で引けないことがあるので走査する。
function Set-WiaProperty($props, [int]$id, $value) {
  foreach ($p in $props) {
    if ($p.PropertyID -eq $id) { $p.Value = $value; return $true }
  }
  return $false
}

function Get-WiaProperty($props, [int]$id) {
  foreach ($p in $props) {
    if ($p.PropertyID -eq $id) { return $p.Value }
  }
  return $null
}

# ── 機器の探索 ─────────────────────────────────────────────────────────────
try {
  $manager = New-Object -ComObject WIA.DeviceManager
} catch {
  Fail 1 "WIA.DeviceManager を作成できません: $($_.Exception.Message)"
}

$found = @()
foreach ($info in $manager.DeviceInfos) {
  $name = ''
  try { $name = $info.Properties('Name').Value } catch { }
  $desc = ''
  try { $desc = $info.Properties('Description').Value } catch { }
  $found += [pscustomobject]@{ name = "$name"; deviceId = "$($info.DeviceID)"; description = "$desc"; info = $info }
}

if ($ListDevices) {
  Write-Result @{ ok = $true; devices = @($found | Select-Object name, deviceId, description) }
  exit 0
}

if (-not $ProbeConfiguration -and [string]::IsNullOrWhiteSpace($Out)) { Fail 1 '-Out is required' }

$target = $null
if (-not [string]::IsNullOrWhiteSpace($DeviceId)) {
  $target = $found | Where-Object { $_.deviceId -eq $DeviceId } | Select-Object -First 1
}
if ($null -eq $target) {
  $target = $found | Where-Object { $_.name -and $_.name.ToLower().Contains($DeviceNameMatch.ToLower()) } | Select-Object -First 1
}
if ($null -eq $target) {
  Fail 2 "matching WIA device not found (looked for '$DeviceNameMatch')"
}

# ── 接続 ───────────────────────────────────────────────────────────────────
try {
  $device = $target.info.Connect()
} catch {
  Fail 3 "Connect failed: $($_.Exception.Message)"
}

try {
  $item = $device.Items.Item(1)   # 1 始まり
} catch {
  Fail 3 "device has no scan item: $($_.Exception.Message)"
}

# ── プロパティ設定 ─────────────────────────────────────────────────────────
# 🔴 **解像度を先、領域を後。** WIA の XEXTENT/YEXTENT は「現在の解像度でのピクセル数」で、
#    多くのドライバは解像度を変えた瞬間に領域を全面へ戻す。逆順にすると、
#    設定は成功したように見えて**静かに全面スキャンになる**。
try {
  $props = $item.Properties
  if (-not (Set-WiaProperty $props $WIA_IPS_XRES $Dpi)) { Fail 5 'XRES not settable' }
  if (-not (Set-WiaProperty $props $WIA_IPS_YRES $Dpi)) { Fail 5 'YRES not settable' }

  # 色は intent と datatype の両方を立てる（片方しか見ないドライバが両種類ある）
  Set-WiaProperty $props $WIA_IPS_CUR_INTENT $WIA_INTENT_COLOR | Out-Null
  Set-WiaProperty $props $WIA_IPA_DATATYPE $WIA_DATA_COLOR | Out-Null

  if (-not (Set-WiaProperty $props $WIA_IPS_XPOS $XPos)) { Fail 5 'XPOS not settable' }
  if (-not (Set-WiaProperty $props $WIA_IPS_YPOS $YPos)) { Fail 5 'YPOS not settable' }
  if (-not (Set-WiaProperty $props $WIA_IPS_XEXTENT $XExtent)) { Fail 5 'XEXTENT not settable' }
  if (-not (Set-WiaProperty $props $WIA_IPS_YEXTENT $YExtent)) { Fail 5 'YEXTENT not settable' }
} catch {
  Fail 5 "property set failed: $($_.Exception.Message)"
}

# 読み戻す。ドライバが値を丸めた/無視したことが**ログに残る**ようにする
# （残さないと、後で「なぜか小さい画像」という謎だけが残る）。
$readback = @{
  xres    = Get-WiaProperty $props $WIA_IPS_XRES
  yres    = Get-WiaProperty $props $WIA_IPS_YRES
  xpos    = Get-WiaProperty $props $WIA_IPS_XPOS
  ypos    = Get-WiaProperty $props $WIA_IPS_YPOS
  xextent = Get-WiaProperty $props $WIA_IPS_XEXTENT
  yextent = Get-WiaProperty $props $WIA_IPS_YEXTENT
}

if ($ProbeConfiguration) {
  $matches = ([int]$readback.xres -eq $Dpi) -and ([int]$readback.yres -eq $Dpi) -and
    ([int]$readback.xpos -eq $XPos) -and ([int]$readback.ypos -eq $YPos) -and
    ([int]$readback.xextent -eq $XExtent) -and ([int]$readback.yextent -eq $YExtent)
  if (-not $matches) { Fail 5 'requested scan configuration was not honored' }
  Write-Result @{ ok = $true; device = $target.name; readback = $readback }
  exit 0
}

# ── 取り込み ───────────────────────────────────────────────────────────────
try {
  $image = $item.Transfer($FORMAT_JPEG)
} catch {
  Fail 4 "Transfer failed: $($_.Exception.Message)"
}

if (Test-Path -LiteralPath $Out) { Remove-Item -LiteralPath $Out -Force }

$format = 'JPEG'
$tmpBmp = $null
try {
  if ($image.FormatID -ne $FORMAT_JPEG) {
    # ドライバが JPEG の GUID を無視して BMP を返すことがある。ここで詰め直す。
    $tmpBmp = [System.IO.Path]::ChangeExtension($Out, '.bmp')
    if (Test-Path -LiteralPath $tmpBmp) { Remove-Item -LiteralPath $tmpBmp -Force }
    $image.SaveFile($tmpBmp)

    Add-Type -AssemblyName System.Drawing
    $bmp = [System.Drawing.Image]::FromFile($tmpBmp)
    try {
      $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
      $params = New-Object System.Drawing.Imaging.EncoderParameters 1
      $params.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), 85
      $bmp.Save($Out, $codec, $params)
    } finally {
      # ⚠️ Save が投げても中間の .bmp を残さない。残すと次回の SaveFile が
      #    「既に在る」で落ちるうえ、免許証の画像が無期限にディスクへ残る。
      # ⚠️ -ErrorAction SilentlyContinue は必須。$ErrorActionPreference='Stop' なので、
      #    後片付けが失敗すると **finally から新しい例外が飛び、本来の $bmp.Save() の
      #    例外を置き換える**。現場の人が見る失敗理由が「削除できない」に化けて、
      #    遠隔から検証できない唯一の層で誤診を招く。catch 側（下）と同じ扱いに揃える。
      $bmp.Dispose()
      if ($tmpBmp -and (Test-Path -LiteralPath $tmpBmp)) {
        Remove-Item -LiteralPath $tmpBmp -Force -ErrorAction SilentlyContinue
      }
    }
    $format = 'BMP->JPEG'
  } else {
    $image.SaveFile($Out)
  }
} catch {
  if ($tmpBmp -and (Test-Path -LiteralPath $tmpBmp)) { Remove-Item -LiteralPath $tmpBmp -Force -ErrorAction SilentlyContinue }
  Fail 4 "SaveFile failed: $($_.Exception.Message)"
}

$bytes = (Get-Item -LiteralPath $Out).Length

# 🔴 **取り込んだ画像の実寸**と、**ドライバへ設定して読み戻した領域**は別物。
#    前者は「実際に何が撮れたか」、後者は「何を頼んだか（ドライバが丸めた後）」。
#    領域が黙って無視された場合、後者は要求どおりに見えるのに前者だけが全面サイズになる。
#    Node 側は最終的に JPEG 本体を parseJpegInfo で測るが、
#    ここで両方を出しておくとログだけで原因が切り分けられる。
$imageWidth = 0
$imageHeight = 0
try { $imageWidth = [int]$image.Width } catch { }
try { $imageHeight = [int]$image.Height } catch { }

Write-Result @{
  ok          = $true
  device      = $target.name
  deviceId    = $target.deviceId
  width       = $imageWidth
  height      = $imageHeight
  extentWidth  = [int]$readback.xextent
  extentHeight = [int]$readback.yextent
  bytes       = [int]$bytes
  format      = $format
  readback    = $readback
}
exit 0
