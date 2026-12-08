// @vitest-environment node
// 守卫: 正式版の最小安装器（大王 11-20 訂正: 1 台ずつ登録・管理者不要・確認が出ない・命令を打たない・外せる・旧ブックを付け替えられる）
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { LEDGER_PKG, MAC_WEF_NAME, SHEET_MAIN, TEMPLATE_MAIN, WIN_CMDS, bookTemplate, ledgerBook, buildPackage, ids, macCommand, winCmd, winPs1 } from './webInstaller.mjs';
import { bookRefVersion, manifestId } from '../local-host/install.mjs';
import { staleRefBookFile } from '../local-host/fixtures/staleRef.mjs';

const ROOT = path.join(__dirname, '..');
const I = ids();
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'webinst-'));
const part = (f, name) => execFileSync('unzip', ['-p', f, name.replace(/[[\]*?]/g, '\\$&')], { encoding: 'utf8' });

describe('Id と版は manifest から読む（手で書き写さない）', () => {
  it('正式版と本機版は別の Id', () => {
    expect(I.prodId).toBe(manifestId(fs.readFileSync(path.join(ROOT, 'manifest.prod.xml'), 'utf8')));
    expect(I.devId).toBe(manifestId(fs.readFileSync(path.join(ROOT, 'manifest.xml'), 'utf8')));
    expect(I.prodId).not.toBe(I.devId);
    expect(I.prodVersion).toMatch(/^\d+\.\d+\.\d+\.\d+$/);
  });
});

describe('Book.xltx: 新しいブックで面板が自動で読まれる（「開単」タブを押さずに出す）', () => {
  const dir = tmp(), f = path.join(dir, 'Book.xltx');
  fs.writeFileSync(f, bookTemplate());
  it('壊れていない zip・種類は「模板」', () => {
    execFileSync('unzip', ['-tq', f]);
    expect(part(f, '[Content_Types].xml')).toContain(`PartName="/xl/workbook.xml" ContentType="${TEMPLATE_MAIN}"`);
  });
  it('面板の印は正式版の Id・版（版が違うと開くたびに「アドイン エラー」〔11-19 実測〕）', () => {
    expect(bookRefVersion(fs.readFileSync(f), I.prodId)).toBe(I.prodVersion);
    expect(bookRefVersion(fs.readFileSync(f), I.devId)).toBeUndefined();
  });
  it('Excel 自身が書く形と同じ（store・共有運行時を文書と一緒に起こす印・作業窓へのつながり）', () => {
    const we = part(f, 'xl/webextensions/webextension1.xml');
    const real = execFileSync('unzip', ['-p', staleRefBookFile(), 'xl/webextensions/webextension1.xml'], { encoding: 'utf8' });
    for (const s of ['store="developer" storeType="Registry"', '<we:backgroundApp state="1" runtimeId="RN.PaneUrl"/>']) { expect(real).toContain(s); expect(we).toContain(s); }
    expect(part(f, '_rels/.rels')).toContain('Target="xl/webextensions/taskpanes.xml"');
    expect(part(f, 'xl/webextensions/_rels/taskpanes.xml.rels')).toContain('Target="webextension1.xml"');
    expect(part(f, 'xl/webextensions/taskpanes.xml')).toContain('visibility="0"'); // 作業窓は勝手に開かない（タブだけ）
  });
  it('同じ入力なら同じバイト（消すときに「我々の物か」を中身で見分ける）・個人の場所が入っていない', () => {
    expect(bookTemplate().equals(fs.readFileSync(f))).toBe(true);
    expect(fs.readFileSync(f).toString('latin1')).not.toMatch(/Users|absPath/);
  });
});

describe('開単台帳.xlsx: デスクトップの台帳ブックを開けば面板が自動で読まれる（統括窓 11-20 の験收）', () => {
  const dir = tmp(), f = path.join(dir, 'l.xlsx');
  fs.writeFileSync(f, ledgerBook());
  it('普通のブック（模板ではない）・面板の印は正式版・ほかの部品は Book.xltx と同じ', () => {
    execFileSync('unzip', ['-tq', f]);
    expect(part(f, '[Content_Types].xml')).toContain(`PartName="/xl/workbook.xml" ContentType="${SHEET_MAIN}"`);
    expect(part(f, '[Content_Types].xml')).not.toContain(TEMPLATE_MAIN);
    expect(bookRefVersion(fs.readFileSync(f), I.prodId)).toBe(I.prodVersion);
    const t = tmp(), g = path.join(t, 'Book.xltx');
    fs.writeFileSync(g, bookTemplate());
    for (const n of ['xl/webextensions/webextension1.xml', 'xl/webextensions/taskpanes.xml', '_rels/.rels', 'xl/workbook.xml']) expect(part(f, n)).toBe(part(g, n));
  });
});

describe('Windows: 双撃の .cmd → PowerShell（管理者不要・確認が出ない・命令を打たない）', () => {
  const ps = winPs1(I);
  it('.cmd は ASCII だけ・CRLF・ps1 に動作名と落としたファイルを渡すだけ', () => {
    for (const [f, a] of Object.entries(WIN_CMDS)) {
      const c = winCmd(a);
      expect(f).toMatch(/^[\x20-\x7e]+\.cmd$/);
      expect(c).toMatch(/^[\x00-\x7f]*$/);
      expect(c).not.toMatch(/[^\r]\n/);
      expect(c).toContain(`-File "%~dp0kaitan-web.ps1" ${a} %*`);
      expect(c).toContain('pause'); // 黒い窓がすぐ消えない
    }
  });
  it('ps1 は UTF-8 BOM（5.1 が日本語を読める）・CRLF・Id と版は manifest のもの', () => {
    expect(ps.startsWith('﻿')).toBe(true);
    expect(ps).not.toMatch(/[^\r]\n/);
    expect(ps).toContain(`$Id = '${I.prodId}'`);
    expect(ps).toContain(`$Ver = '${I.prodVersion}'`);
    expect(ps).toContain(`$DevId = '${I.devId}'`);
  });
  it('触るのは当前用户の所だけ（HKLM・管理者・証書・信頼の変更なし）', () => {
    expect(ps).not.toMatch(/HKLM|RunAs|Cert:|Import-Certificate|certutil|Set-ExecutionPolicy|TrustedCatalogs/i);
    expect(ps).toContain("$Wef = 'HKCU:\\Software\\Microsoft\\Office\\16.0\\WEF\\Developer'");
    expect(ps).toContain("Join-Path $env:APPDATA 'Microsoft\\Excel\\XLSTART'");
    expect(ps).not.toContain('localhost');
  });
  const fn = (name) => ps.slice(ps.indexOf(`function ${name} {`), ps.indexOf('\r\n}\r\n', ps.indexOf(`function ${name} {`)));
  it('どの動作も、変える前に Excel が開いていないか見る', () => {
    for (const n of ['Install', 'InstallTemplate', 'Uninstall', 'RemoveLocal', 'FixBook']) {
      const b = fn(n);
      const first = b.search(/New-Item|Copy-Item|Remove-Item|New-ItemProperty|Remove-ItemProperty|Stop-Process|ZipFile/);
      expect(b.indexOf('GuardExcel')).toBeGreaterThan(-1);
      expect(b.indexOf('GuardExcel')).toBeLessThan(first);
    }
  });
  it('install: 網上版の manifest を写して登録・デスクトップに台帳（あれば上書きしない）・空白の新規ブックは触らない', () => {
    const b = fn('Install');
    expect(b).toContain("New-ItemProperty -Path $Wef -Name $Id -Value (Join-Path $App 'manifest.xml')");
    expect(ps).toContain("$Ledger = Join-Path ([Environment]::GetFolderPath('Desktop')) '開単台帳.xlsx'");
    expect(b).toMatch(/if \(Test-Path -LiteralPath \$Ledger\) \{[^}]*触りません[^}]*\} else \{\s*Copy-Item -LiteralPath \(Join-Path \$Here 'kaitan-ledger\.xlsx'\) -Destination \$Ledger\r\n/);
    // 既定ブックは既定では入れない（PC の全新規ブックが変わる・統括窓 11-20）。触るのは「前の版の我々の物」を揃える 1 行だけ
    const tpl = b.split('\r\n').filter((l) => /\$Tpl|XlStart/.test(l));
    expect(tpl).toHaveLength(1);
    expect(tpl[0]).toMatch(/^  if \(\$oldMine -and \(Test-Path -LiteralPath \$Tpl\) -and \(\(Hash \$Tpl\) -eq \$oldMine\)\) \{ Copy-Item/);
    expect(b.indexOf('$oldMine = Hash')).toBeLessThan(b.indexOf("-Destination (Join-Path $App 'Book.xltx')")); // 上書きする前の中身で見分ける
    expect(b).toContain('Registered $DevId'); // 本機版が残っていたら知らせる（タブが 2 つ）
  });
  it('任意の既定ブック（8-optional）: 別人の既定ブックは上書きしない・先に install が要る', () => {
    const b = fn('InstallTemplate');
    expect(b).toMatch(/\(Test-Path -LiteralPath \$Tpl\) -and \(\(Hash \$Tpl\) -ne \(Hash \(Join-Path \$App 'Book\.xltx'\)\)\)\) \{ Big [^}]*; exit 1 \}/);
    expect(b.indexOf('exit 1 }')).toBeLessThan(b.indexOf('-Destination $Tpl'));
    expect(ps).toContain("'template' { InstallTemplate }");
  });
  it('uninstall: 既定ブックは我々の物（中身が同じ）だけ消す', () => {
    expect(fn('Uninstall')).toMatch(/\(Hash \$Tpl\) -eq \(Hash \(Join-Path \$App 'Book\.xltx'\)\)\)\) \{ Remove-Item -LiteralPath \$Tpl/);
    expect(fn('Uninstall')).not.toContain('$Ledger'); // 台帳は消さない（伝票が入っている）
  });
  it('remove-old-local: h 包の配信役・自動起動・登録・修復の近道を外す（修復が残ると本機版を登録し直してしまう）', () => {
    const b = fn('RemoveLocal');
    expect(b).toContain("-Name 'RecycleNaviExcelPanel'");
    expect(b).toContain('Remove-ItemProperty -Path $Wef -Name $DevId');
    expect(b).toContain('Excel パネル修復.lnk');
    expect(b).toContain("*RecycleNavi\\ExcelPanel\\*");
    expect(b).toContain("@('wscript.exe', 'node.exe')"); // 起動役が先（後だと配信役を起こし直される）
    expect(b).not.toMatch(/ExcelPanelWeb/);
  });
  it('fix-book: 本機版の Id（または版違いの正式版）だけを正式版へ・元は .bak・変えなければ .bak を消す', () => {
    const b = fn('FixBook');
    expect(b).toContain("'^xl/webextensions/webextension\\d*\\.xml$'");
    expect(b).toContain('$v.Replace("id=""$DevId""", "id=""$Id""")');
    expect(b).toContain('Copy-Item -LiteralPath $f -Destination $bak');
    expect(b).toContain('Remove-Item -LiteralPath $bak -Force');
  });
});

describe('Mac（外出 Mac・方案甲）: 双撃の .command', () => {
  it('wef に網上版を並べる・本機版の登録名は触らない・管理者不要・模板は置かない', () => {
    const c = macCommand('install');
    expect(c.startsWith('#!/bin/bash\n')).toBe(true);
    expect(c).toContain(`cp manifest.prod.xml "$WEF/${MAC_WEF_NAME}"`);
    expect(c).not.toContain('recycle-navi-excel-v4.manifest.xml');
    expect(c).not.toMatch(/sudo|security |Startup|xltx/);
    expect(c.indexOf('pgrep -x "Microsoft Excel"')).toBeLessThan(c.indexOf('cp '));
    expect(macCommand('uninstall')).toContain(`rm -f "$WEF/${MAC_WEF_NAME}"`);
  });
});

describe('buildPackage: 書き出す物', () => {
  it('Windows・Mac の一式・manifest はそのまま・.command は実行可', () => {
    const r = buildPackage(tmp());
    expect(fs.readdirSync(r.win).sort()).toEqual(['1-install.cmd', '2-fix-book.cmd', '3-remove-old-local.cmd', '8-optional-new-book-template.cmd', '9-uninstall.cmd', 'Book.xltx', 'README.txt', LEDGER_PKG, 'kaitan-web.ps1', 'manifest.prod.xml'].sort());
    expect(fs.readFileSync(path.join(r.win, 'manifest.prod.xml')).equals(fs.readFileSync(path.join(ROOT, 'manifest.prod.xml')))).toBe(true);
    const cmds = fs.readdirSync(r.mac).filter((f) => f.endsWith('.command'));
    expect(cmds).toHaveLength(2);
    for (const f of cmds) expect(fs.statSync(path.join(r.mac, f)).mode & 0o111).not.toBe(0);
  });
});
