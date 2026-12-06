import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * 🔴 Windows PowerShell 5.1 は BOM の無い .ps1 を **ANSI コードページ**で読む（事務所 PC は中文 Windows = GBK、日本語版なら cp932）。
 * UTF-8 の日本語コメントの最後のバイトが先行バイトに当たると、デコーダが改行を巻き込み、
 * **次の行のコードがコメントの一部になって黙って消える**（例外もテスト失敗も出ない）。
 * 2026-10-13 事務所 PC 実測: print-slip.ps1 の `$iw = …` が消えて幅 0 → 伝票が白紙で出た。
 * 同じ形で print-image.ps1（A4 の選択ほか 3 行）・wia-scan.ps1（9 行）のコードも消えていた。
 */
const dir = path.resolve(__dirname, '..', 'scripts');

describe('every PowerShell script with non-ASCII text carries a UTF-8 BOM', () => {
  const scripts = readdirSync(dir).filter(f => f.endsWith('.ps1'));
  it('finds the scripts (guard against an empty glob)', () => {
    expect(scripts).toEqual(expect.arrayContaining(['print-image.ps1', 'print-slip.ps1', 'wia-scan.ps1']));
  });
  it.each(scripts)('%s', (name) => {
    const raw = readFileSync(path.join(dir, name));
    const nonAscii = raw.some(b => b >= 0x80);
    const bom = raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf;
    expect({ name, nonAscii, bom }).toEqual({ name, nonAscii, bom: nonAscii ? true : bom });
  });
});

/**
 * 代理は対話ログオンのタスクで動く。PrintDocument の既定（PrintControllerWithStatusDialog）だと、
 * 刷るたびに事務所 PC の画面へ「印刷中」の小窓（取消ボタン付き）が出る —— 押されると紙が出ないまま戻る。
 */
describe('printing scripts never show the .NET print status dialog', () => {
  it.each(['print-image.ps1', 'print-slip.ps1'])('%s', (name) => {
    const code = readFileSync(path.join(dir, name), 'utf8').split('\n').filter(l => !l.trim().startsWith('#')).join('\n');
    expect(code).toMatch(/\$doc\.PrintController\s*=\s*New-Object System\.Drawing\.Printing\.StandardPrintController/);
  });
});

/**
 * PowerShell 5.1 は param(...) の既定値の中で $PSScriptRoot を空にする（2026-10-13 事務所 PC 実測:
 * install-windows.ps1 が「Split-Path : Cannot bind argument to parameter 'Path' because it is an empty string」で止まった）。
 */
describe('no script derives a default from $PSScriptRoot inside its param block', () => {
  it.each(readdirSync(dir).filter(f => f.endsWith('.ps1')))('%s', (name) => {
    const text = readFileSync(path.join(dir, name), 'utf8');
    const start = text.search(/^param\(/m);
    const block = start < 0 ? '' : text.slice(start, text.indexOf('\n)', start));
    expect(block).not.toMatch(/\$PSScriptRoot/i);
  });
});

/**
 * デスクトップ用の .cmd は cp932／GBK／UTF-8 のどれで読まれても同じになるよう ASCII だけにし、
 * 中身は BOM 付きの .ps1 へ任せる。かつ「全 node.exe を止める」ような手は絶対に書かない（事務所 PC は 1 つの代理だけが本番）。
 */
describe('desktop launchers', () => {
  it.each(['start-agent.cmd', 'enable-autostart.cmd', 'hide-agent-window.cmd'])('%s is ASCII-only and delegates to a .ps1', (name) => {
    const raw = readFileSync(path.join(dir, name));
    expect(raw.some(b => b >= 0x80)).toBe(false);
    expect(raw.toString('latin1')).toMatch(/-File \\*"?%~dp0[a-z-]+\.ps1/);
  });
  it.each(['start-agent.ps1', 'enable-autostart.ps1', 'hide-agent-window.ps1'])('%s never kills processes', (name) => {
    expect(readFileSync(path.join(dir, name), 'utf8')).not.toMatch(/Stop-Process|taskkill|Unregister-ScheduledTask/i);
  });
});

/**
 * 登録タスクが管理者権限で動くと、普通の権限の PowerShell からは代理の CommandLine が読めず、
 * プロセス列挙だけでは「動いていない」と誤判定して二重起動を試みる（A 審の P2）。
 * タスクの State を併用し、権限が上で判定できない node.exe がある時は起動を見送る。
 */
describe('start-agent.ps1 does not misjudge an elevated agent as stopped', () => {
  const code = readFileSync(path.join(dir, 'start-agent.ps1'), 'utf8');
  it('also checks the scheduled task state', () => expect(code).toMatch(/\$task\.State -eq 'Running'/));
  it('refuses to start when an unreadable node.exe exists and the caller is not admin', () => {
    expect(code).toMatch(/-not \(Test-Admin\) -and @\(Get-UnreadableNode\)\.Count -gt 0/);
  });
});

/**
 * 🔴 ログオン時のタスクが node.exe を直接起動すると黒い窓が開き、窓の中をクリックすると「選択」モードで代理が固まる
 * （2026-10-15 営業中に固まり、Windows 再起動になった）。登録は conhost --headless で窓を出さない形にする。
 * 既存の登録（直接起動）も同じ代理と認め、enable-autostart.ps1 が「別物」と拒まないこと。
 */
describe('the logon task runs the agent without a console window', () => {
  const code = (name: string) => readFileSync(path.join(dir, name), 'utf8').split('\n').filter(l => !l.trim().startsWith('#')).join('\n');
  it('install-windows.ps1 registers powershell -WindowStyle Hidden', () => {
    expect(code('install-windows.ps1')).toMatch(/New-ScheduledTaskAction -Execute \$psExe -Argument \$hiddenArgs/);
    expect(code('install-windows.ps1')).toMatch(/\$hiddenArgs = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command "& '''/);
  });
  // 3 本の脚本が同じ文字列を組み立てないと、片方が登録した形をもう片方が「別物」と拒む。
  it('the hidden PowerShell arguments are built identically in all three scripts', () => {
    const tail = `-WindowStyle Hidden -Command "& ''' + $X + ''' ''' + $entry + '''; exit $LASTEXITCODE"'`;
    expect(code('install-windows.ps1')).toContain(tail.replace('$X', '$NodeExe'));
    expect(code('enable-autostart.ps1')).toContain(tail.replace('$X', '$nodeExe'));
    expect(code('hide-agent-window.ps1')).toContain(tail.replace('$X', '$nodeExe'));
  });
  it('hide-agent-window.ps1 reverts on any failure after switching', () => {
    expect(code('hide-agent-window.ps1')).toMatch(/try \{\s+Switch-Action \$t\.Action/);
    expect(code('hide-agent-window.ps1')).toMatch(/try \{\s+Switch-Action \$direct/);
  });
});

/**
 * 🔴 PowerShell の関数は配列を返すと 1 件ずつ流し直すので、1 件だけのとき `(Get-X).Count` は CIM オブジェクト自身になり、
 * その .Count は **$null** になる（CIM の型は .Count の補完を受けない）。2026-10-15 事務所 PC 実測: 代理が 1 つ動いているのに
 * 「起動しませんでした」と誤判定し、正しく動いていた新版を旧版へ戻した。件数は必ず `@(Get-X).Count` で数える。
 */
describe('process counts are taken with @() so a single process is not $null', () => {
  it.each(readdirSync(dir).filter(f => f.endsWith('.ps1')))('%s', (name) => {
    const code = readFileSync(path.join(dir, name), 'utf8').split('\n').filter(l => !l.trim().startsWith('#')).join('\n');
    expect(code).not.toMatch(/(?<!@)\(Get-[A-Za-z]+[^()]*\)\.Count/);
  });
});
