import { mkdtempSync, existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Logger } from '../log';
import type { PowerShellResult } from '../util/powershell';
import { createSlipWindowsPrinter } from './slipWindows';

const nullLogger: Logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {}, prune: () => {} };
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function harness(result: Partial<PowerShellResult> | Error) {
  const tempDir = mkdtempSync(path.join(tmpdir(), 'slip-win-test-'));
  dirs.push(tempDir);
  const seen: { args: string[]; timeoutMs: number; files: string[]; bytes: string[] }[] = [];
  const run = vi.fn(async (args: string[], timeoutMs: number) => {
    const dir = args[args.indexOf('-ImageDir') + 1]!;
    const files = readdirSync(dir).sort();
    seen.push({ args, timeoutMs, files, bytes: files.map(f => readFileSync(path.join(dir, f), 'utf8')) });
    if (result instanceof Error) throw result;
    return { stdout: '', stderr: '', code: 0, timedOut: false, ...result };
  });
  const printer = createSlipWindowsPrinter({ scriptPath: 'C:\\agent\\scripts\\print-slip.ps1',
    printerName: 'EPSON8299EE (PX-M791FT Series)', tempDir, run, timeoutMs: 25_000, logger: nullLogger });
  return { printer, run, seen, tempDir };
}
const OK = { stdout: 'noise\n{"ok":true,"printer":"EPSON","pages":2}\n' };

describe('slip printing through the Windows driver', () => {
  it('hands every page to one spool job on the named printer, in order, then removes the images', async () => {
    const h = harness(OK);
    expect(await h.printer.print(7, [Buffer.from('p1'), Buffer.from('p2')])).toEqual({ printed: true });
    expect(h.run).toHaveBeenCalledTimes(1);
    const call = h.seen[0]!;
    expect(call.files).toEqual(['page-001.jpg', 'page-002.jpg']);
    expect(call.bytes).toEqual(['p1', 'p2']);
    expect(call.args.slice(-5, -3)).toEqual(['C:\\agent\\scripts\\print-slip.ps1', '-ImageDir']);
    expect(call.args.slice(-2)).toEqual(['-PrinterName', 'EPSON8299EE (PX-M791FT Series)']);
    expect(readdirSync(h.tempDir)).toEqual([]);
  });

  it('orders pages past nine correctly (zero padded)', async () => {
    const h = harness(OK);
    await h.printer.print(7, Array.from({ length: 11 }, (_, i) => Buffer.from(`p${i + 1}`)));
    expect(h.seen[0]!.bytes).toEqual(Array.from({ length: 11 }, (_, i) => `p${i + 1}`));
  });

  it('rechecks validity before spooling and reports NOT_SENT when the job has gone stale', async () => {
    const h = harness(OK);
    const beforeSubmit = vi.fn(async () => { throw new Error('expired'); });
    expect(await h.printer.print(7, [Buffer.from('p1')], { beforeSubmit }))
      .toEqual({ printed: false, printError: 'SLIP_PRINT_NOT_SENT' });
    expect(h.run).not.toHaveBeenCalled();
    expect(readdirSync(h.tempDir)).toEqual([]);
  });

  it('never waits longer than the job has left', async () => {
    const h = harness(OK);
    await h.printer.print(7, [Buffer.from('p1')], { beforeSubmit: async () => {}, remainingMs: () => 4000 });
    expect(h.seen[0]!.timeoutMs).toBe(4000);
  });

  it.each([
    [1, 'SLIP_PRINT_NOT_SENT'], [2, 'SLIP_PRINT_NOT_SENT'], [4, 'SLIP_PRINT_NOT_SENT'], [3, 'SLIP_PRINT_UNCONFIRMED'],
  ])('script exit %i → %s (only failures before the spooler may fall back to Chrome)', async (code, printError) => {
    const h = harness({ code, stdout: `{"ok":false,"code":${code},"message":"x"}` });
    expect(await h.printer.print(7, [Buffer.from('p1')])).toEqual({ printed: false, printError });
  });

  it('treats a timeout, a crash without a JSON line, or a spawn failure as unknown (paper may be out)', async () => {
    expect(await harness({ timedOut: true, code: 1 }).printer.print(7, [Buffer.from('p1')]))
      .toEqual({ printed: false, printError: 'SLIP_PRINT_UNCONFIRMED' });
    expect(await harness({ code: 1, stdout: 'Fatal' }).printer.print(7, [Buffer.from('p1')]))
      .toEqual({ printed: false, printError: 'SLIP_PRINT_UNCONFIRMED' });
    const crash = harness(new Error('spawn failed'));
    expect(await crash.printer.print(7, [Buffer.from('p1')]))
      .toEqual({ printed: false, printError: 'SLIP_PRINT_UNCONFIRMED' });
    expect(readdirSync(crash.tempDir)).toEqual([]);
  });

  it('does not call it printed when fewer pages reached the spooler than were sent', async () => {
    const h = harness({ stdout: '{"ok":true,"printer":"EPSON","pages":1}' });
    expect(await h.printer.print(7, [Buffer.from('p1'), Buffer.from('p2')]))
      .toEqual({ printed: false, printError: 'SLIP_PRINT_UNCONFIRMED' });
  });

  it('refuses an empty page list without touching the printer', async () => {
    const h = harness(OK);
    expect(await h.printer.print(7, [])).toEqual({ printed: false, printError: 'SLIP_PRINT_NOT_SENT' });
    expect(h.run).not.toHaveBeenCalled();
    expect(existsSync(h.tempDir)).toBe(true);
  });
});
