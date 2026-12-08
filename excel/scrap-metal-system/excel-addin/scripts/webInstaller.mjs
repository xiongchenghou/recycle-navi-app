// 正式版（網上の面板）の最小安装器を組む（大王 11-20 訂正: 店の Office は第三方の共用号＝M365 統一配信は不可 → 1 台ずつ登録）。
//   node scripts/webInstaller.mjs <出力先>   … <出力先>/win・<出力先>/mac を作る
// やること（どちらも当前用户だけ・管理者不要・証書なし・本機小服務なし・手で打つ命令なし＝双撃だけ）:
//   Windows: manifest.prod.xml を %LOCALAPPDATA% に写し HKCU\…\WEF\Developer に登録（h 包と同じ口・網上の住所だけ）
//            + デスクトップに「開単台帳.xlsx」（面板の印入り）＝開くと面板が自動で読まれ「開単」タブが出る〔未実測〕
//            空白の新しいブックは触らない（統括窓 11-20: XLSTART の既定ブックは PC の全ての新規ブックを変える＝
//            夫人の別の仕事にも印が付き、断網では新規ブックのたびに Excel のエラー・既定の字体も変わる）。
//            XLSTART の Book.xltx は任意（既定は入れない）: 8-optional-new-book-template を双撃したときだけ
//            双撃: 1-install / 2-fix-book（旧ブックを上に落とす）/ 3-remove-old-local（h 包を外す）/ 9-uninstall
//   Mac:     wef フォルダへ manifest.prod.xml（外出 Mac は方案甲＝本機版と並べる）。模板は置かない（断網が多い Mac で
//            新しいブックのたびに網上版を読みに行って Excel のエラーが出るのを避ける）
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const tag = (xml, t) => {
  const m = new RegExp(`<${t}>\\s*([^<\\s]+)\\s*</${t}>`).exec(xml);
  if (!m) throw new Error(`<${t}> がありません`);
  return m[1];
};
/** 正式版と本機版の Id・版（manifest から読む。手で書き写さない） */
export function ids() {
  const prod = read('manifest.prod.xml'), dev = read('manifest.xml');
  return { prodId: tag(prod, 'Id'), prodVersion: tag(prod, 'Version'), devId: tag(dev, 'Id') };
}

// ── 開単台帳.xlsx（デスクトップ）と Book.xltx（任意の既定ブック）。中身は同じで種類だけ違う。11-19 Mac Excel が保存したブック（fixtures/stale-ref-0100/ の部品）と同じ部品で、
//    面板の印だけ正式版にし、種類を「模板」にする。store="developer" storeType="Registry" は Excel 自身が書いた値 ──
const NS_MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_PR = 'http://schemas.openxmlformats.org/package/2006/relationships';
const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
export const TEMPLATE_MAIN = 'application/vnd.openxmlformats-officedocument.spreadsheetml.template.main+xml';
export const SHEET_MAIN = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml';
export function templateParts({ prodId, prodVersion }, main = TEMPLATE_MAIN) {
  return [
    ['[Content_Types].xml', `${X}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${main}"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/webextensions/taskpanes.xml" ContentType="application/vnd.ms-office.webextensiontaskpanes+xml"/><Override PartName="/xl/webextensions/webextension1.xml" ContentType="application/vnd.ms-office.webextension+xml"/></Types>`],
    ['_rels/.rels', `${X}<Relationships xmlns="${NS_PR}"><Relationship Id="rId2" Type="http://schemas.microsoft.com/office/2011/relationships/webextensiontaskpanes" Target="xl/webextensions/taskpanes.xml"/><Relationship Id="rId1" Type="${NS_R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${X}<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_R}"><workbookPr/><bookViews><workbookView/></bookViews><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets><calcPr calcId="191029"/></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${X}<Relationships xmlns="${NS_PR}"><Relationship Id="rId2" Type="${NS_R}/styles" Target="styles.xml"/><Relationship Id="rId1" Type="${NS_R}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`],
    ['xl/worksheets/sheet1.xml', `${X}<worksheet xmlns="${NS_MAIN}" xmlns:r="${NS_R}"><dimension ref="A1"/><sheetViews><sheetView tabSelected="1" workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="18.75"/><sheetData/><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>`],
    // 字体は既定（游ゴシック 11・Windows 日本語版の新規ブックと同じ）。中国語版 Windows で違って見えるかは〔未実測〕
    ['xl/styles.xml', `${X}<styleSheet xmlns="${NS_MAIN}"><fonts count="1"><font><sz val="11"/><color theme="1"/><name val="游ゴシック"/><family val="2"/><charset val="128"/><scheme val="minor"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"><alignment vertical="center"/></xf></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"><alignment vertical="center"/></xf></cellXfs><cellStyles count="1"><cellStyle name="標準" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
    ['xl/webextensions/taskpanes.xml', `${X}<wetp:taskpanes xmlns:wetp="http://schemas.microsoft.com/office/webextensions/taskpanes/2010/11"><wetp:taskpane dockstate="right" visibility="0" width="350" row="0"><wetp:webextensionref xmlns:r="${NS_R}" r:id="rId1"/></wetp:taskpane></wetp:taskpanes>`],
    ['xl/webextensions/_rels/taskpanes.xml.rels', `${X}<Relationships xmlns="${NS_PR}"><Relationship Id="rId1" Type="http://schemas.microsoft.com/office/2011/relationships/webextension" Target="webextension1.xml"/></Relationships>`],
    // backgroundApp state=1 runtimeId=RN.PaneUrl＝共有運行時を文書と一緒に起こす（面板の setStartupBehavior(load) が書くのと同じ）
    ['xl/webextensions/webextension1.xml', `${X}<we:webextension xmlns:we="http://schemas.microsoft.com/office/webextensions/webextension/2010/11" id="{5E2B7C1A-3D4F-4A6B-9C8D-1E2F3A4B5C6D}"><we:reference id="${prodId}" version="${prodVersion}" store="developer" storeType="Registry"/><we:alternateReferences/><we:properties/><we:bindings/><we:snapshot xmlns:r="${NS_R}"/><we:extLst><a:ext xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" uri="{0858819E-0033-43BF-8937-05EC82904868}"><we:backgroundApp state="1" runtimeId="RN.PaneUrl"/></a:ext></we:extLst></we:webextension>`],
  ];
}

/** 最小の zip 書き出し（deflate・日時は固定＝同じ入力なら同じバイト） */
export function zip(parts) {
  const locals = [], cds = [];
  let off = 0;
  for (const [name, text] of parts) {
    const raw = Buffer.from(text, 'utf8'), data = zlib.deflateRawSync(raw), crc = zlib.crc32(raw), nm = Buffer.from(name, 'utf8');
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(8, 8);
    h.writeUInt16LE(0, 10); h.writeUInt16LE(0x21, 12); h.writeUInt32LE(crc, 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(raw.length, 22);
    h.writeUInt16LE(nm.length, 26); h.writeUInt16LE(0, 28);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(8, 10);
    c.writeUInt16LE(0, 12); c.writeUInt16LE(0x21, 14); c.writeUInt32LE(crc, 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24);
    c.writeUInt16LE(nm.length, 28); c.writeUInt32LE(off, 42);
    locals.push(h, nm, data); cds.push(c, nm);
    off += 30 + nm.length + data.length;
  }
  const cd = Buffer.concat(cds), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(parts.length, 8); e.writeUInt16LE(parts.length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, e]);
}
export const bookTemplate = (i = ids()) => zip(templateParts(i));
/** デスクトップに置く台帳ブック（普通の .xlsx・面板の印入り） */
export const ledgerBook = (i = ids()) => zip(templateParts(i, SHEET_MAIN));
export const LEDGER_PKG = 'kaitan-ledger.xlsx'; // 包の中は ASCII（zip を Windows で開いても名前が化けない）
export const LEDGER_DESKTOP = '開単台帳.xlsx';

// ── Windows: 双撃の .cmd（ASCII だけ＝どの言語版の cmd でも化けない）→ PowerShell 本体（UTF-8 BOM＝5.1 が日本語を読める） ──
export const WIN_CMDS = {
  '1-install.cmd': 'install',
  '2-fix-book.cmd': 'fixbook',
  '3-remove-old-local.cmd': 'removelocal',
  '8-optional-new-book-template.cmd': 'template',
  '9-uninstall.cmd': 'uninstall',
};
export function winCmd(action) {
  return ['@echo off', `powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0kaitan-web.ps1" ${action} %*`, 'echo.', 'pause', ''].join('\r\n');
}
export function winPs1({ prodId, prodVersion, devId }) {
  const body = String.raw`# 開単パネル（正式版・網上）の登録。当前用户だけ・管理者不要・証書なし。*.cmd から呼ばれる（手で打たない）
param([Parameter(Position = 0)][string]$Action = 'install', [Parameter(ValueFromRemainingArguments = $true)][string[]]$Files)
$ErrorActionPreference = 'Stop'
$Id = '${prodId}'
$Ver = '${prodVersion}'
$DevId = '${devId}'
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$App = Join-Path $env:LOCALAPPDATA 'RecycleNavi\ExcelPanelWeb'
$Wef = 'HKCU:\Software\Microsoft\Office\16.0\WEF\Developer'
$XlStart = Join-Path $env:APPDATA 'Microsoft\Excel\XLSTART'
$Tpl = Join-Path $XlStart 'Book.xltx'
$Ledger = Join-Path ([Environment]::GetFolderPath('Desktop')) '開単台帳.xlsx'

function Say([string]$m) { Write-Host $m }
function Big([string]$m) { Write-Host ''; Write-Host '  ████████████████████████████████████████'; Write-Host "    $m"; Write-Host '  ████████████████████████████████████████'; Write-Host '' }
function ExcelOpen { [bool](Get-Process -Name EXCEL -ErrorAction SilentlyContinue) }
function Hash([string]$f) { if (Test-Path -LiteralPath $f) { (Get-FileHash -LiteralPath $f -Algorithm SHA256).Hash } else { '' } }
function Registered([string]$name) { (Test-Path $Wef) -and ($null -ne (Get-ItemProperty -Path $Wef -Name $name -ErrorAction SilentlyContinue)) }
# 何かを変える前に: Excel が開いていたら止める（強制終了しない＝打ちかけを守る）
function GuardExcel { if (ExcelOpen) { Big 'Excel を全部閉じてから、もう一度（何も変えていません）'; exit 1 } }

function Install {
  GuardExcel
  New-Item -ItemType Directory -Force -Path $App | Out-Null
  Copy-Item -LiteralPath (Join-Path $Here 'manifest.prod.xml') -Destination (Join-Path $App 'manifest.xml') -Force
  $oldMine = Hash (Join-Path $App 'Book.xltx')
  Copy-Item -LiteralPath (Join-Path $Here 'Book.xltx') -Destination (Join-Path $App 'Book.xltx') -Force
  # 任意の既定ブックを前に入れていた PC だけ: 我々の物（前の版と同じ中身）なら新しい版へ揃える＝版を上げても 9-uninstall で外せる
  if ($oldMine -and (Test-Path -LiteralPath $Tpl) -and ((Hash $Tpl) -eq $oldMine)) { Copy-Item -LiteralPath (Join-Path $App 'Book.xltx') -Destination $Tpl -Force; Say '（任意の既定ブックも新しい版にしました）' }
  if (-not (Test-Path $Wef)) { New-Item -Path $Wef -Force | Out-Null }
  New-ItemProperty -Path $Wef -Name $Id -Value (Join-Path $App 'manifest.xml') -PropertyType String -Force | Out-Null
  Say '① Excel へ登録しました（網上の開単パネル）'
  # 開くと面板が自動で読まれる台帳ブック（面板の印入り）をデスクトップへ。空白の新しいブックは触らない
  # 既にあれば上書きしない（打った伝票が入っている）
  if (Test-Path -LiteralPath $Ledger) {
    Say "② デスクトップの「開単台帳」は既にあります。触りません（「アドイン エラー」が出るなら 2-fix-book の上へドラッグ）"
  } else {
    Copy-Item -LiteralPath (Join-Path $Here 'kaitan-ledger.xlsx') -Destination $Ledger
    Say '② デスクトップに「開単台帳」を置きました'
  }
  if (Registered $DevId) { Say '⚠ 前の本機版（h 包）も入っています → 「3-remove-old-local」を双撃して外してください（「開単」が 2 つ出ます）' }
  Big '完了。デスクトップの「開単台帳」を開く → 上に「開単」タブ'
}

# 任意（既定は入れない）: 空白の新しいブックにも面板の印を付ける＝この PC の全ての新規ブックが変わる
function InstallTemplate {
  GuardExcel
  if (-not (Test-Path -LiteralPath (Join-Path $App 'Book.xltx'))) { Big '先に 1-install を双撃してください（何も変えていません）'; exit 1 }
  New-Item -ItemType Directory -Force -Path $XlStart | Out-Null
  if ((Test-Path -LiteralPath $Tpl) -and ((Hash $Tpl) -ne (Hash (Join-Path $App 'Book.xltx')))) { Big '既に別の既定ブック（XLSTART\Book.xltx）があります。触りません'; exit 1 }
  Copy-Item -LiteralPath (Join-Path $App 'Book.xltx') -Destination $Tpl -Force
  Say '⚠ この PC の空白の新しいブック全部に「開単」の印が付きます（断網では開くたびに Excel のエラー）。やめるときは 9-uninstall'
  Big '完了。空白のブックでも「開単」タブが出ます'
}

function Uninstall {
  GuardExcel
  if (Registered $Id) { Remove-ItemProperty -Path $Wef -Name $Id }
  # 既定ブックは我々が置いた物（中身が同じ）だけ消す
  if ((Test-Path -LiteralPath $Tpl) -and ((Hash $Tpl) -eq (Hash (Join-Path $App 'Book.xltx')))) { Remove-Item -LiteralPath $Tpl -Force }
  if (Test-Path -LiteralPath $App) { Remove-Item -LiteralPath $App -Recurse -Force }
  # デスクトップの開単台帳は消さない（打った伝票が入っている）
  Big '外しました（網上の開単パネルの登録・我々の既定ブック）。デスクトップの「開単台帳」は残しています'
}

# 前の本機版（h 包: 配信役・自動起動・本機版の登録・修復の近道）を外す。写しと証書は残す（証書を外すと「はい」が出るので触らない）
function RemoveLocal {
  GuardExcel
  # 起動役（wscript・配信役が落ちると起こし直す）を先に止め、それから配信役（node）
  foreach ($exe in @('wscript.exe', 'node.exe')) {
    Get-CimInstance Win32_Process -Filter "Name='$exe'" -ErrorAction SilentlyContinue |
      Where-Object { $_.CommandLine -like '*RecycleNavi\ExcelPanel\*' } |
      ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  }
  Remove-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'RecycleNaviExcelPanel' -ErrorAction SilentlyContinue
  if (Registered $DevId) { Remove-ItemProperty -Path $Wef -Name $DevId }
  $lnk = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Excel パネル修復.lnk'
  if (Test-Path -LiteralPath $lnk) { Remove-Item -LiteralPath $lnk -Force }
  Say '本機版を外しました（配信役・自動起動・登録・スタートの「Excel パネル修復」）'
  Say '前に本機版で開いたブックが「アドイン エラー」を出すときは、そのブックを「2-fix-book」の上に落としてください'
}

# 旧ブックの面板の印（本機版 Id か、版の違う正式版）を正式版の Id・版へ付け替える。元は .bak-日時 で残す
function FixBook {
  if (-not $Files -or $Files.Count -eq 0) { Big 'ブック（.xlsx）をこの「2-fix-book」のアイコンの上にドラッグしてください'; exit 1 }
  GuardExcel
  Add-Type -AssemblyName System.IO.Compression
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $utf8 = New-Object System.Text.UTF8Encoding $false
  foreach ($f in $Files) {
    if (-not (Test-Path -LiteralPath $f) -or ($f -notmatch '\.(xlsx|xlsm)$')) { Say "飛ばしました（.xlsx/.xlsm ではない）: $f"; continue }
    $bak = "$f.bak-" + (Get-Date -Format 'yyyyMMddHHmmss')
    Copy-Item -LiteralPath $f -Destination $bak -Force
    $n = 0
    $z = [System.IO.Compression.ZipFile]::Open($f, 'Update')
    try {
      foreach ($e in @($z.Entries)) {
        if ($e.FullName -notmatch '^xl/webextensions/webextension\d*\.xml$') { continue }
        $r = New-Object System.IO.StreamReader($e.Open(), $utf8); $t = $r.ReadToEnd(); $r.Close()
        $next = [regex]::Replace($t, '<we:reference\b[^>]*>', [System.Text.RegularExpressions.MatchEvaluator] {
            param($m)
            $v = $m.Value
            if ($v.Contains("id=""$DevId""") -or $v.Contains("id=""$Id""")) {
              $v = $v.Replace("id=""$DevId""", "id=""$Id""")
              $v = [regex]::Replace($v, 'version="[^"]*"', "version=""$Ver""")
            }
            $v
          })
        if ($next -ne $t) {
          $name = $e.FullName; $e.Delete()
          $w = New-Object System.IO.StreamWriter(($z.CreateEntry($name)).Open(), $utf8); $w.Write($next); $w.Close()
          $n++
        }
      }
    } finally { $z.Dispose() }
    if ($n -gt 0) { Say "付け替えました（正式版 $Ver）: $f"; Say "  元のブック: $bak" }
    else { Remove-Item -LiteralPath $bak -Force; Say "直す所はありません: $f" }
  }
}

switch ($Action) {
  'install' { Install }
  'uninstall' { Uninstall }
  'removelocal' { RemoveLocal }
  'fixbook' { FixBook }
  'template' { InstallTemplate }
  default { Say "使い方: 1-install / 2-fix-book / 3-remove-old-local / 9-uninstall を双撃（$Action は知らない）"; exit 1 }
}
`;
  return '﻿' + body.replace(/\r?\n/g, '\r\n');
}

// ── Mac（外出 Mac・方案甲）: 双撃の .command。wef に正式版を並べるだけ（本機版は触らない） ──
export const MAC_WEF_NAME = 'recycle-navi-excel-web.manifest.xml';
export function macCommand(action) {
  const head = [
    '#!/bin/bash',
    '# 開単パネル（正式版・網上）を Excel に並べる／外す。管理者不要。外出 Mac の本機版（開単パネル（外出・断網用））は触らない',
    'cd "$(dirname "$0")" || exit 1',
    'WEF="$HOME/Library/Containers/com.microsoft.Excel/Data/Documents/wef"',
    'if pgrep -x "Microsoft Excel" >/dev/null; then echo; echo "  Excel を全部閉じてから、もう一度（何も変えていません）"; echo; read -n 1 -s -r -p "（何かキーで閉じる）"; exit 1; fi',
  ];
  const act = action === 'install'
    ? ['mkdir -p "$WEF"', `cp manifest.prod.xml "$WEF/${MAC_WEF_NAME}"`, 'echo "登録しました。Excel → ホーム「アドイン」→ 開発者向け →「開単パネル」（網上版。外出・断網は「開単パネル（外出・断網用）」）"']
    : [`rm -f "$WEF/${MAC_WEF_NAME}"`, 'echo "外しました（網上版の登録だけ。本機版はそのまま）"'];
  return [...head, ...act, 'echo', 'read -n 1 -s -r -p "（何かキーで閉じる）"', ''].join('\n');
}

export const README_WIN = `開単パネル（正式版・網上）Windows 登録 —— 双撃だけ。管理者不要・証書なし・本機小服務なし・命令を打たない

1-install.cmd          … 登録（何度でもよい）。デスクトップに「開単台帳」を置く（あれば触らない）→ 開くと「開単」タブが自動で出る
2-fix-book.cmd         … 前に本機版で開いたブックが「アドイン エラー」を出すとき、そのブックをこのアイコンの上にドラッグ
3-remove-old-local.cmd … 前の本機版（h 包）を外す（同じ PC に「開単」が 2 つ出ないように）
8-optional-new-book-template.cmd … 任意・普段は使わない。空白の新しいブック全部にも「開単」を出す（PC の全新規ブックが変わる）
9-uninstall.cmd        … 正式版の登録を外す（デスクトップの開単台帳は残す）

どれも Excel を全部閉じてから。開いていたら何も変えずに止まります。
断網・配信元に届かないとき Excel は「必要なリソースをダウンロードできませんでした」を出す → 台帳の表に直接入力（台帳 D1 の案内）。
`;

/** <out>/win・<out>/mac に書き出す */
export function buildPackage(out) {
  const i = ids();
  const win = path.join(out, 'win'), mac = path.join(out, 'mac');
  fs.mkdirSync(win, { recursive: true }); fs.mkdirSync(mac, { recursive: true });
  const mf = fs.readFileSync(path.join(ROOT, 'manifest.prod.xml'));
  fs.writeFileSync(path.join(win, 'manifest.prod.xml'), mf);
  fs.writeFileSync(path.join(win, 'Book.xltx'), bookTemplate(i));
  fs.writeFileSync(path.join(win, LEDGER_PKG), ledgerBook(i));
  fs.writeFileSync(path.join(win, 'kaitan-web.ps1'), winPs1(i));
  for (const [f, a] of Object.entries(WIN_CMDS)) fs.writeFileSync(path.join(win, f), winCmd(a));
  fs.writeFileSync(path.join(win, 'README.txt'), '﻿' + README_WIN.replace(/\n/g, '\r\n'));
  fs.writeFileSync(path.join(mac, 'manifest.prod.xml'), mf);
  for (const [f, a] of [['開単パネル（網上版）を入れる.command', 'install'], ['開単パネル（網上版）を外す.command', 'uninstall']]) {
    fs.writeFileSync(path.join(mac, f), macCommand(a), { mode: 0o755 });
  }
  return { win, mac, ...i };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = process.argv[2];
  if (!out) { console.error('使い方: node scripts/webInstaller.mjs <出力先>'); process.exit(1); }
  const r = buildPackage(path.resolve(out));
  console.log(`書き出しました: ${r.win} / ${r.mac}（正式版 ${r.prodId} ${r.prodVersion}）`);
}
