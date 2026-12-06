import { promises as fs } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { main } from './probe';
import { CAPS_WITH_EXT, STATUS_PWG_STATE } from './scan/__fixtures__/esclFixtures';

/**
 * defect 2, end-to-end: `--scan-test` without `--scanner` must honor a real `.env`
 * (`SCAN_BACKEND=escl` / `SCANNER_URL=...`) instead of silently falling through to the
 * Windows-only WIA backend. This is the exact scenario reproduced on real hardware:
 *
 *   node dist/probe.js --scan-test --out /tmp/x.jpg     (with a valid .env on macOS)
 *   => 失敗しました: protocol_error: wia-scan.ps1 produced no JSON line (exit 127)
 *
 * `probe.test.ts` already unit-tests the pure fallback logic (`esclBaseFromEnvValues`).
 * This file additionally proves `main()` itself is wired to use it, by running a real local
 * eSCL HTTP server (same technique as `scan/escl.integration.test.ts`) and checking that the
 * scan actually completes through it — which is only possible on a non-Windows dev/CI machine
 * if the ESCL backend (not WIA/PowerShell) was the one actually used.
 */

const JPEG = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08]),
  (() => {
    const b = Buffer.alloc(4);
    b.writeUInt16BE(70, 0); // height
    b.writeUInt16BE(100, 2); // width
    return b;
  })(),
  Buffer.from([0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xff, 0xd9]),
]);

let server: http.Server;
let baseUrl: string;
let tmpDir: string;
let envPath: string;
let outPath: string;
let previousEnvOverride: string | undefined;

beforeEach(async () => {
  // 各 --scan-test 実行は plain / musthonor の2回スキャンする。ScanJobs を POST するたびに
  // NextDocument の呼び出し回数をリセットして、2回とも正しく1ページ返す。
  let nextDocCallsForCurrentJob = 0;
  server = http.createServer((req, res) => {
    req.resume();
    const url = req.url ?? '';
    if (url === '/eSCL/ScannerCapabilities') {
      res.writeHead(200, { 'content-type': 'text/xml' });
      return res.end(CAPS_WITH_EXT);
    }
    if (url === '/eSCL/ScannerStatus') {
      res.writeHead(200, { 'content-type': 'text/xml' });
      return res.end(STATUS_PWG_STATE);
    }
    if (url === '/eSCL/ScanJobs' && req.method === 'POST') {
      nextDocCallsForCurrentJob = 0;
      res.writeHead(201, { location: `${baseUrl}/eSCL/ScanJobs/1` });
      return res.end();
    }
    if (url.endsWith('/NextDocument')) {
      nextDocCallsForCurrentJob++;
      if (nextDocCallsForCurrentJob === 1) {
        res.writeHead(200, { 'content-type': 'image/jpeg' });
        return res.end(JPEG);
      }
      res.writeHead(404);
      return res.end();
    }
    if (req.method === 'DELETE') {
      res.writeHead(200);
      return res.end();
    }
    res.writeHead(500);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'probe-defect2-'));
  envPath = path.join(tmpDir, '.env');
  outPath = path.join(tmpDir, 'out.jpg');
  await fs.writeFile(envPath, `SCAN_BACKEND=escl\nSCANNER_URL=${baseUrl}\n`, 'utf8');

  previousEnvOverride = process.env.SCANNER_AGENT_ENV;
  process.env.SCANNER_AGENT_ENV = envPath;
});

afterEach(async () => {
  if (previousEnvOverride === undefined) delete process.env.SCANNER_AGENT_ENV;
  else process.env.SCANNER_AGENT_ENV = previousEnvOverride;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await fs.rm(tmpDir, { recursive: true, force: true });
});

describe('main() --scan-test without --scanner (defect 2, reproduced on real hardware)', () => {
  it('honors .env SCAN_BACKEND=escl / SCANNER_URL and actually scans through eSCL, not WIA', async () => {
    const code = await main(['--scan-test', '--out', outPath]);
    expect(code).toBe(0);

    // WIA(PowerShell) は macOS/Linux では起動自体に失敗し、runScan の外側で catch されて
    // outPath には一切書き込まれない。ファイルが書けていて、かつこのサーバーが返した
    // JPEG と一致するということは、eSCL 経路が実際に使われて完走した証拠になる。
    const written = await fs.readFile(outPath);
    expect(written.equals(JPEG)).toBe(true);
  });
});
