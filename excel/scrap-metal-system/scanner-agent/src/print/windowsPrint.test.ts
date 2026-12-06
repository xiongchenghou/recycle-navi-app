import { describe, expect, it } from 'vitest';
import { createDeadline } from '../jobs/deadline';
import type { Logger } from '../log';
import type { PowerShellResult } from '../util/powershell';
import type { PrintRequest } from './PrinterBackend';
import { createWindowsPrinter, listWindowsPrinters } from './windowsPrint';

const nullLogger: Logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  prune: () => {},
};

/**
 * ⚠️ **この options はスプレッドを含むので、必須プロパティの型検査をすり抜ける。**
 * `...(cond ? {} : { printerName })` が在ると TypeScript は「必須なのに無い」を報告しない
 * （実測: `colorMode` を必須にしてもこの harness だけ無傷で通り、スプレッドの無い
 * `probe.ts` は TS2741 で落ちた）。**ここに項目を足したら手で書くこと** ——
 * 型に守られていない場所なので、忘れると `-ColorMode undefined` が実際に飛ぶ。
 */
function harness(
  result: Partial<PowerShellResult>,
  printerName?: string,
  colorMode: string = 'color'
) {
  const calls: string[][] = [];
  const printer = createWindowsPrinter({
    options: {
      scriptPath: 'C:\\agent\\scripts\\print-image.ps1',
      ...(printerName === undefined ? {} : { printerName }),
      colorMode,
      requestTimeoutMs: 25_000,
    },
    run: async (args) => {
      calls.push(args);
      return { stdout: '', stderr: '', code: 0, timedOut: false, ...result };
    },
    logger: nullLogger,
  });
  return { printer, calls };
}

function request(): PrintRequest {
  return {
    jobId: 9,
    side: 'FRONT',
    data: Buffer.from([0xff, 0xd8]),
    mime: 'image/jpeg',
    imagePath: 'C:\\temp\\scan-9.jpg',
    deadline: createDeadline(25_000, Date.now),
  };
}

describe('windows print backend', () => {
  it('checks the selected paper-copy colour without printing an image', async () => {
    const { printer, calls } = harness({ stdout: '{"ok":true,"supportsColor":true}' });
    expect(await printer.validateConfiguration?.()).toEqual({ ok: true });
    expect(calls[0]).toContain('-ProbeConfiguration');
    expect(calls[0]).not.toContain('-Image');
  });

  it('rejects colour when the Windows driver reports a monochrome-only printer', async () => {
    const { printer } = harness({ stdout: '{"ok":false,"code":5}', code: 5 });
    expect(await printer.validateConfiguration?.()).toMatchObject({
      ok: false,
      code: 'PRINT_COLOR_UNSUPPORTED',
    });
  });

  it('prints and reports success', async () => {
    const { printer, calls } = harness({
      stdout: '{"ok":true,"printer":"EPSON PX-M791FT Series","pages":1}',
    });
    expect(await printer.print(request())).toEqual({ printed: true });
    expect(calls[0]).toContain('C:\\agent\\scripts\\print-image.ps1');
    expect(calls[0]).toContain('-Image');
    expect(calls[0]).toContain('C:\\temp\\scan-9.jpg');
  });

  it('passes the printer name when configured, and omits it otherwise', async () => {
    const named = harness({ stdout: '{"ok":true}' }, 'EPSON PX-M791FT Series');
    await named.printer.print(request());
    expect(named.calls[0]).toContain('-PrinterName');
    expect(named.calls[0]).toContain('EPSON PX-M791FT Series');

    const unnamed = harness({ stdout: '{"ok":true}' });
    await unnamed.printer.print(request());
    expect(unnamed.calls[0]).not.toContain('-PrinterName');
  });

  /**
   * 🔴 紙の色は **windows 経路にも通っていなければならない**（大王の裁定 2026-09-05）。
   *
   * <p>ここが抜けていたのが元の欠陥: `PRINT_COLOR_MODE` は IPP 経路だけが読んでおり、
   * IPP が形式を拒んで windows へ落ちた便は**設定と無関係にドライバ既定の色**で出ていた。
   * 同じ 1 枚の身分証が、経路が変わっただけで白黒になる ——
   * しかも紙は装订されて独立に監査へ出るので、後から見分けがつかない。</p>
   */
  it('passes the colour mode through to the script', async () => {
    const colour = harness({ stdout: '{"ok":true}' }, undefined, 'color');
    await colour.printer.print(request());
    expect(colour.calls[0]).toContain('-ColorMode');
    expect(colour.calls[0]?.[colour.calls[0].indexOf('-ColorMode') + 1]).toBe('color');

    const mono = harness({ stdout: '{"ok":true}' }, undefined, 'monochrome');
    await mono.printer.print(request());
    expect(mono.calls[0]?.[mono.calls[0].indexOf('-ColorMode') + 1]).toBe('monochrome');
  });

  /**
   * 紙の色は**後から確かめられない**（スプーラは色を報告せず、紙はファイルへ綴じられる）。
   * だから「彩色を頼んだのに機器がカラー非対応」は、その場でログに出す以外に気づく手がない。
   */
  it('warns when colour was requested but the printer cannot do it', async () => {
    const logs: string[] = [];
    const printer = createWindowsPrinter({
      options: {
        scriptPath: 'C:\\agent\\scripts\\print-image.ps1',
        colorMode: 'color',
        requestTimeoutMs: 25_000,
      },
      run: async () => ({
        stdout: '{"ok":true,"printer":"X","pages":1,"color":true,"supportsColor":false}',
        stderr: '',
        code: 0,
        timedOut: false,
      }),
      logger: { ...nullLogger, warn: (m) => logs.push(m) },
    });

    expect(await printer.print(request())).toEqual({ printed: true });
    expect(logs).toContain('windows_print_color_unsupported');
  });

  it('stays quiet when the printer reports colour support', async () => {
    const logs: string[] = [];
    const printer = createWindowsPrinter({
      options: {
        scriptPath: 'C:\\agent\\scripts\\print-image.ps1',
        colorMode: 'color',
        requestTimeoutMs: 25_000,
      },
      run: async () => ({
        stdout: '{"ok":true,"printer":"X","pages":1,"color":true,"supportsColor":true}',
        stderr: '',
        code: 0,
        timedOut: false,
      }),
      logger: { ...nullLogger, warn: (m) => logs.push(m) },
    });

    await printer.print(request());
    expect(logs).toEqual([]);
  });

  it('reads the last non-empty line through PowerShell banner noise', async () => {
    const { printer } = harness({
      stdout: 'Windows PowerShell\r\nCopyright (C)\r\n\r\n{"ok":true,"printer":"X"}\r\n\r\n',
    });
    expect(await printer.print(request())).toEqual({ printed: true });
  });

  it('turns a missing printer into a short printError', async () => {
    const { printer } = harness({
      stdout: '{"ok":false,"code":2,"message":"プリンター \'X\' が見つかりません"}',
      code: 2,
    });
    const out = await printer.print(request());
    expect(out.printed).toBe(false);
    expect(out.printError).toContain('printer not found');
  });

  it('reports a print failure', async () => {
    const { printer } = harness({ stdout: '{"ok":false,"code":3,"message":"out of paper"}', code: 3 });
    const out = await printer.print(request());
    expect(out).toMatchObject({ printed: false });
    expect(out.printError).toContain('exit 3');
  });

  it('reports a timeout', async () => {
    const { printer } = harness({ stdout: '', code: 1, timedOut: true });
    const out = await printer.print(request());
    expect(out.printed).toBe(false);
    expect(out.printError).toContain('timed out');
  });

  it('reports missing output as a contract failure rather than success', async () => {
    const { printer } = harness({ stdout: 'nothing structured here', code: 0 });
    const out = await printer.print(request());
    expect(out.printed).toBe(false);
  });

  // printError は DB に入り画面にも出る。Windows の生エラー文（パス・利用者名込み）は載せない。
  it('never copies the raw Windows message into printError', async () => {
    const { printer } = harness({
      stdout: '{"ok":false,"code":3,"message":"C:\\\\Users\\\\架空太郎\\\\Desktop に書けません"}',
      code: 3,
    });
    const out = await printer.print(request());
    expect(out.printError).not.toContain('架空太郎');
    expect(out.printError).not.toContain('C:\\Users');
  });

  it('never throws even when the runner rejects', async () => {
    const printer = createWindowsPrinter({
      options: { scriptPath: 's.ps1', requestTimeoutMs: 1000 },
      run: async () => {
        throw new Error('spawn ENOENT');
      },
      logger: nullLogger,
    });
    const out = await printer.print(request());
    expect(out.printed).toBe(false);
    expect(typeof out.printError).toBe('string');
  });

  it('is named "windows"', () => {
    expect(harness({}).printer.name).toBe('windows');
  });
});

describe('listWindowsPrinters', () => {
  it('parses the -ListPrinters payload', async () => {
    const names = await listWindowsPrinters(
      async (args) => {
        expect(args).toContain('-ListPrinters');
        return {
          stdout:
            '{"ok":true,"printers":["EPSON PX-M791FT Series","Microsoft Print to PDF"],"default":"EPSON PX-M791FT Series"}',
          stderr: '',
          code: 0,
          timedOut: false,
        };
      },
      's.ps1',
      5000
    );
    expect(names).toEqual(['EPSON PX-M791FT Series', 'Microsoft Print to PDF']);
  });

  it('returns [] when the script says nothing useful', async () => {
    const names = await listWindowsPrinters(
      async () => ({ stdout: 'banner only', stderr: '', code: 0, timedOut: false }),
      's.ps1',
      5000
    );
    expect(names).toEqual([]);
  });
});
