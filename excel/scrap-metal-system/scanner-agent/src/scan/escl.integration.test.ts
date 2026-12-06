import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDeadline } from '../jobs/deadline';
import { AgentError } from '../jobs/errors';
import type { Logger } from '../log';
import { lanHttp } from '../net/lanHttp';
import { CAPS_WITH_EXT, STATUS_PWG_STATE, STATUS_SCAN_STATE } from './__fixtures__/esclFixtures';
import { createEsclBackend, rewriteLocation } from './escl';

const JPEG = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08]),
  (() => {
    const b = Buffer.alloc(4);
    b.writeUInt16BE(827, 0);
    b.writeUInt16BE(1181, 2);
    return b;
  })(),
  Buffer.from([0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xff, 0xd9]),
]);

interface Handler {
  (req: http.IncomingMessage, res: http.ServerResponse): void;
}

let server: http.Server;
let baseUrl: string;
let hits: string[];
let handler: Handler;

const nullLogger: Logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  prune: () => {},
};

beforeEach(async () => {
  hits = [];
  handler = defaultHandler();
  server = http.createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`);
    req.resume();
    handler(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function defaultHandler(
  overrides: Partial<Record<string, Handler>> = {},
  locationFor?: (base: string) => string
) {
  let nextDocumentCalls = 0;
  return (req: http.IncomingMessage, res: http.ServerResponse) => {
    const url = req.url ?? '';
    const custom = overrides[url] ?? overrides[url.replace(/\/\d+$/, '/:id')];
    if (custom) return custom(req, res);

    if (url === '/eSCL/ScannerCapabilities') {
      res.writeHead(200, { 'content-type': 'text/xml' });
      return res.end(CAPS_WITH_EXT);
    }
    if (url === '/eSCL/ScannerStatus') {
      res.writeHead(200, { 'content-type': 'text/xml' });
      return res.end(STATUS_PWG_STATE);
    }
    if (url === '/eSCL/ScanJobs' && req.method === 'POST') {
      const loc = locationFor ? locationFor(baseUrl) : `${baseUrl}/eSCL/ScanJobs/4711`;
      res.writeHead(201, { location: loc });
      return res.end();
    }
    if (url.endsWith('/NextDocument')) {
      nextDocumentCalls++;
      if (nextDocumentCalls === 1) {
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
  };
}

function backend(sleep: (ms: number) => Promise<void> = async () => {}) {
  return createEsclBackend({
    options: {
      baseUrl,
      region: { xOffset: 0, yOffset: 0, width: 1181, height: 827 },
      dpi: 300,
      mustHonor: false,
      requestTimeoutMs: 2000,
    },
    http: lanHttp,
    logger: nullLogger,
    sleep,
  });
}

function scanArgs() {
  return { jobId: 42, dpi: 300, outPath: '/tmp/unused.jpg', deadline: createDeadline(20_000, Date.now) };
}

describe('escl transport — happy path', () => {
  it('validates the configured DPI and RGB mode without starting a scan job', async () => {
    expect(await backend().validateConfiguration?.()).toEqual({ ok: true });
    expect(hits).toEqual(['GET /eSCL/ScannerCapabilities']);
  });

  it('creates a job, fetches the page, and releases the job', async () => {
    const result = await backend().scan(scanArgs());
    expect(result.mime).toBe('image/jpeg');
    expect(result.data.equals(JPEG)).toBe(true);
    expect(hits).toContain('POST /eSCL/ScanJobs');
    expect(hits).toContain('GET /eSCL/ScanJobs/4711/NextDocument');
    expect(hits.some((h) => h.startsWith('DELETE /eSCL/ScanJobs/4711'))).toBe(true);
  });

  // 領域を無視する機種で札を切り出すときの px/mm の分母。ここが黙って落ちると
  // 切り出しは「札の長辺 85.6mm から逆算」へ静かに退化するので、実際に載ることを見る。
  it('carries the platen width in mm, taken from the capabilities', async () => {
    const result = await backend().scan(scanArgs());
    expect(result.platenWidthMm).toBeCloseTo(216, 1); // MaxWidth 2551 / 300inch
  });

  it('sends the ScanSettings body the pure layer built', async () => {
    let body = '';
    handler = (req, res) => {
      if (req.url === '/eSCL/ScanJobs') {
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
          body = Buffer.concat(chunks).toString('utf8');
          res.writeHead(201, { location: `${baseUrl}/eSCL/ScanJobs/1` });
          res.end();
        });
        return;
      }
      defaultHandler()(req, res);
    };
    await backend().scan(scanArgs());
    expect(body).toContain('escl:ThreeHundredthsOfInches');
    expect(body).toContain('<pwg:Width>1181</pwg:Width>');
    // このフィクスチャは DocumentFormatExt を申告しているので送る
    expect(body).toContain('<scan:DocumentFormatExt>image/jpeg</scan:DocumentFormatExt>');
  });

  it('reports the model from the capabilities in healthCheck', async () => {
    const h = await backend().healthCheck();
    expect(h.ok).toBe(true);
    expect(h.model).toBe('EPSON PX-M791FT');
  });
});

describe('escl transport — the Location header cannot be trusted', () => {
  it('keeps only the path and re-attaches the configured host', async () => {
    // 機器が別ネットワークのホストを返してくる（実在する不具合）
    handler = defaultHandler({}, () => 'http://192.0.2.99:9/eSCL/ScanJobs/777');
    const result = await backend().scan(scanArgs());
    expect(result.data.equals(JPEG)).toBe(true);
    expect(hits).toContain('GET /eSCL/ScanJobs/777/NextDocument');
  });

  it('accepts a bare path', async () => {
    handler = defaultHandler({}, () => '/eSCL/ScanJobs/888');
    await backend().scan(scanArgs());
    expect(hits).toContain('GET /eSCL/ScanJobs/888/NextDocument');
  });

  it('recovers the path from a syntactically broken Location (Xerox-style)', () => {
    expect(rewriteLocation('http://10.0.0.5', 'http://[fe80/eSCL/ScanJobs/4060')).toBe(
      'http://10.0.0.5/eSCL/ScanJobs/4060'
    );
  });

  it('keeps a non-default port from the configured base, not from Location', () => {
    expect(rewriteLocation('http://10.0.0.5:8080', 'http://1.2.3.4:631/eSCL/ScanJobs/1')).toBe(
      'http://10.0.0.5:8080/eSCL/ScanJobs/1'
    );
  });

  it('fails loudly when there is no Location at all', async () => {
    handler = (req, res) => {
      if (req.url === '/eSCL/ScanJobs') {
        res.writeHead(201);
        return res.end();
      }
      defaultHandler()(req, res);
    };
    await expect(backend().scan(scanArgs())).rejects.toThrowError(AgentError);
  });
});

describe('escl transport — retries and failures', () => {
  it('retries NextDocument through two 503s', async () => {
    let n = 0;
    const slept: number[] = [];
    handler = (req, res) => {
      if ((req.url ?? '').endsWith('/NextDocument')) {
        n++;
        if (n <= 2) {
          res.writeHead(503);
          return res.end();
        }
        if (n === 3) {
          res.writeHead(200, { 'content-type': 'image/jpeg' });
          return res.end(JPEG);
        }
        res.writeHead(404);
        return res.end();
      }
      defaultHandler()(req, res);
    };
    const result = await backend(async (ms) => {
      slept.push(ms);
    }).scan(scanArgs());
    expect(result.data.equals(JPEG)).toBe(true);
    expect(slept).toEqual([1000, 1000]);
  });

  it('retries ScanJobs on 503 too', async () => {
    let n = 0;
    handler = (req, res) => {
      if (req.url === '/eSCL/ScanJobs' && req.method === 'POST') {
        n++;
        if (n === 1) {
          res.writeHead(503);
          return res.end();
        }
        res.writeHead(201, { location: `${baseUrl}/eSCL/ScanJobs/5` });
        return res.end();
      }
      defaultHandler()(req, res);
    };
    await expect(backend().scan(scanArgs())).resolves.toBeDefined();
    expect(n).toBe(2);
  });

  it('turns a 404 on capabilities into scanner_not_found (eSCL unsupported)', async () => {
    handler = (_req, res) => {
      res.writeHead(404);
      res.end();
    };
    const h = await backend().healthCheck();
    expect(h.ok).toBe(false);
    await expect(backend().scan(scanArgs())).rejects.toMatchObject({ code: 'scanner_not_found' });
  });

  it('refuses to start while the scanner reports Processing', async () => {
    handler = (req, res) => {
      if (req.url === '/eSCL/ScannerStatus') {
        res.writeHead(200, { 'content-type': 'text/xml' });
        return res.end(STATUS_SCAN_STATE); // Processing
      }
      defaultHandler()(req, res);
    };
    await expect(backend().scan(scanArgs())).rejects.toMatchObject({ code: 'scanner_busy' });
  });

  it('stops when the job budget is gone instead of looping', async () => {
    handler = (req, res) => {
      if ((req.url ?? '').endsWith('/NextDocument')) {
        res.writeHead(503);
        return res.end();
      }
      defaultHandler()(req, res);
    };
    let t = Date.now();
    const b = createEsclBackend({
      options: {
        baseUrl,
        region: { xOffset: 0, yOffset: 0, width: 1181, height: 827 },
        dpi: 300,
        mustHonor: false,
        requestTimeoutMs: 2000,
      },
      http: lanHttp,
      logger: nullLogger,
      sleep: async () => {
        t += 1000;
      },
    });
    await expect(
      b.scan({ jobId: 1, dpi: 300, outPath: '/tmp/x.jpg', deadline: createDeadline(3000, () => t) })
    ).rejects.toMatchObject({ code: 'scan_timeout' });
  });

  it('classifies a dead host as scanner_unreachable', async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const b = backend();
    await expect(b.scan(scanArgs())).rejects.toMatchObject({ code: 'scanner_unreachable' });
    server = http.createServer(() => {});
  });
});
