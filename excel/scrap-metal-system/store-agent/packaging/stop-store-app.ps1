# 店舗アプリの node.exe だけを止める（他の Node のプログラムは止めない）。撤去の時に Inno Setup が呼ぶ。
param([Parameter(Mandatory = $true)][string]$AppDir)
$root = (Resolve-Path -LiteralPath $AppDir).Path.TrimEnd('\') + '\'
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($root, [StringComparison]::OrdinalIgnoreCase) } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
