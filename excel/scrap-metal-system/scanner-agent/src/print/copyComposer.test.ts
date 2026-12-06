import { describe, expect, it } from 'vitest';
import { createDeadline } from '../jobs/deadline';
import type { PowerShellResult } from '../util/powershell';
import { createPowerShellCopyComposer } from './copyComposer';

function result(stdout = '{"ok":true,"width":2480,"height":3508}'): PowerShellResult {
  return { stdout, stderr: '', code: 0, timedOut: false };
}

describe('copy composer', () => {
  it('passes only source, destination, captured time and plate to PowerShell', async () => {
    const calls: string[][] = [];
    const composer = createPowerShellCopyComposer({
      scriptPath: 'C:\\agent\\scripts\\compose-copy-image.ps1',
      requestTimeoutMs: 10_000,
      run: async (args) => {
        calls.push(args);
        return result();
      },
      readFile: async () => Buffer.from('composed'),
    });

    const out = await composer.compose({
      imagePath: 'C:\\temp\\scan-77.jpg',
      outputPath: 'C:\\temp\\copy-77.jpg',
      data: Buffer.from('raw'),
      mime: 'image/jpeg',
      capturedAtMs: Date.parse('2026-09-07T03:04:05.000Z'),
      plateNo: '千葉 100 あ 12-34',
      deadline: createDeadline(20_000, () => 0),
    });

    expect(out).toEqual({
      data: Buffer.from('composed'),
      mime: 'image/jpeg',
      imagePath: 'C:\\temp\\copy-77.jpg',
    });
    expect(calls[0]).toEqual([
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      'C:\\agent\\scripts\\compose-copy-image.ps1',
      '-Image',
      'C:\\temp\\scan-77.jpg',
      '-Output',
      'C:\\temp\\copy-77.jpg',
      '-CapturedAtUtc',
      '2026-09-07T03:04:05.000Z',
      '-PlateNo',
      '千葉 100 あ 12-34',
    ]);
    expect(calls[0]?.join(' ')).not.toContain('customer');
    expect(calls[0]?.join(' ')).not.toContain('slip');
  });

  it('prints an honest placeholder when the plate has not been entered yet', async () => {
    const calls: string[][] = [];
    const composer = createPowerShellCopyComposer({
      scriptPath: 'compose.ps1',
      requestTimeoutMs: 10_000,
      run: async (args) => {
        calls.push(args);
        return result();
      },
      readFile: async () => Buffer.alloc(0),
    });
    await composer.compose({
      imagePath: 'scan.jpg',
      outputPath: 'copy.jpg',
      data: Buffer.alloc(0),
      mime: 'image/jpeg',
      capturedAtMs: 0,
      plateNo: null,
      deadline: createDeadline(20_000, () => 0),
    });
    expect(calls[0]?.[calls[0].indexOf('-PlateNo') + 1]).toBe('未入力');
  });

  it('fails closed on timeout or an invalid PowerShell result', async () => {
    const base = {
      scriptPath: 'compose.ps1',
      requestTimeoutMs: 10_000,
      readFile: async () => Buffer.alloc(0),
    };
    const request = {
      imagePath: 'scan.jpg',
      outputPath: 'copy.jpg',
      data: Buffer.alloc(0),
      mime: 'image/jpeg',
      capturedAtMs: 0,
      deadline: createDeadline(20_000, () => 0),
    };
    await expect(
      createPowerShellCopyComposer({
        ...base,
        run: async () => ({ ...result(''), timedOut: true, code: 1 }),
      }).compose(request)
    ).rejects.toThrow(/timed out/);
    await expect(
      createPowerShellCopyComposer({ ...base, run: async () => result('not-json') }).compose(request)
    ).rejects.toThrow(/failed/);
  });
});
