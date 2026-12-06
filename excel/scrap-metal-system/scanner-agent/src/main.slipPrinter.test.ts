import { describe, expect, it, vi } from 'vitest';
import { buildConfig } from './config';
import type { Logger } from './log';
import { buildSlipPrinter, requiredScripts } from './main';
import * as slipWindows from './print/slipWindows';
import * as slipIpp from './print/slipIpp';

const ENV = {
  API_BASE_URL: 'https://api.recycle-navi.co.jp/api', AGENT_ENVIRONMENT: 'production',
  OFFICE_WINDOWS_HOSTNAME: 'OFFICE-PC', SCANNER_AGENT_KEY: 'test-key-not-a-real-one',
  SCAN_BACKEND: 'escl', SCANNER_URL: 'http://192.168.1.50', PRINT_BACKEND: 'none',
};
const OPTS = { hostname: () => 'OFFICE-PC', tmpdir: () => '/tmp', platform: () => 'win32' };
const logger: Logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {}, prune: () => {} };
const IPP = 'ipps://EPSON8299EE.local.:631/ipp/print';
const NAME = 'EPSON8299EE (PX-M791FT Series)';

describe('which channel prints slips (2026-10-13: the driver, because IPP JPEG is slow)', () => {
  it('a printer name wins over the IPP URL and needs print-slip.ps1 on disk', () => {
    const win = vi.spyOn(slipWindows, 'createSlipWindowsPrinter');
    const ipp = vi.spyOn(slipIpp, 'createSlipIppPrinter');
    const config = buildConfig({ ...ENV, SLIP_PRINTER_IPP_URL: IPP, SLIP_PRINTER_NAME: NAME }, OPTS);
    expect(config.slipPrinterName).toBe(NAME);
    expect(buildSlipPrinter(config, logger)).toBeDefined();
    expect(win).toHaveBeenCalledWith(expect.objectContaining({ printerName: NAME }));
    expect(ipp).not.toHaveBeenCalled();
    expect(requiredScripts(config).some(s => s.endsWith('print-slip.ps1'))).toBe(true);
    vi.restoreAllMocks();
  });
  it('without a name the existing IPP channel is unchanged', () => {
    const win = vi.spyOn(slipWindows, 'createSlipWindowsPrinter');
    const config = buildConfig({ ...ENV, SLIP_PRINTER_IPP_URL: IPP }, OPTS);
    expect(buildSlipPrinter(config, logger)).toBeDefined();
    expect(win).not.toHaveBeenCalled();
    expect(requiredScripts(config).some(s => s.endsWith('print-slip.ps1'))).toBe(false);
    vi.restoreAllMocks();
  });
  it('with neither, the agent does not offer slip printing', () => {
    expect(buildSlipPrinter(buildConfig(ENV, OPTS), logger)).toBeUndefined();
  });
});
