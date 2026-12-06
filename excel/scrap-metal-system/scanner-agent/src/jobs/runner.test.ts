import { beforeEach, describe, expect, it } from 'vitest';
import type { ApiClient } from '../api/client';
import type { ApiResult, PollResponse, ProgressResponse, ScanJob, ScannerStatus } from '../api/types';
import { SCANNER_STATUSES } from '../api/types';
import { buildConfig, type AgentConfig } from '../config';
import { canvas, drawCard, fullBedPage, toJpeg } from '../image/__fixtures__/cardFixtures';
import { parseJpegInfo } from '../image/jpegInfo';
import type { Logger } from '../log';
import type { CopyComposeRequest, CopyComposer } from '../print/copyComposer';
import type { PrinterBackend, PrintOutcome } from '../print/PrinterBackend';
import type { HealthResult, ScannerBackend, ScanRequest, ScanResult } from '../scan/ScannerBackend';
import type { TempFiles } from '../util/tempFiles';
import { createAgentState } from './agentState';
import { createPollLoop, FORBIDDEN_POLL_BACKOFF_MS } from './loop';
import { AgentError } from './errors';
import { createRunner } from './runner';

// ── 道具 ───────────────────────────────────────────────────────────────────

/** SOF0 だけの最小 JPEG。寸法検査を通すためにサイズを指定できる。 */
function jpegOf(width: number, height: number, padTo = 0): Buffer {
  const sof = Buffer.alloc(19);
  sof.writeUInt8(0xff, 0);
  sof.writeUInt8(0xc0, 1);
  sof.writeUInt16BE(17, 2);
  sof.writeUInt8(8, 4);
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  sof.writeUInt8(3, 9);
  const head = Buffer.concat([Buffer.from([0xff, 0xd8]), sof, Buffer.from([0xff, 0xd9])]);
  return padTo > head.length ? Buffer.concat([head, Buffer.alloc(padTo - head.length)]) : head;
}

const nullLogger: Logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  prune: () => {},
};

interface ApiCall {
  method: 'poll' | 'progress' | 'result' | 'printResult' | 'fail';
  jobId?: number;
  body: unknown;
}

const OK = <T>(data: T): ApiResult<T> => ({ ok: true, status: 200, data });
const HTTP = (status: number, retryable: boolean): ApiResult<never> => ({
  ok: false,
  status,
  kind: 'http',
  retryable,
});

function fakeApi(script: Partial<Record<ApiCall['method'], Array<ApiResult<unknown>>>> = {}) {
  const calls: ApiCall[] = [];
  const cursors: Record<string, number> = {};
  const next = <T>(method: ApiCall['method'], fallback: ApiResult<T>): ApiResult<T> => {
    const queue = script[method];
    if (!queue) return fallback;
    const i = cursors[method] ?? 0;
    cursors[method] = i + 1;
    return (queue[Math.min(i, queue.length - 1)] as ApiResult<T> | undefined) ?? fallback;
  };
  const api: ApiClient = {
    poll: async (req) => {
      calls.push({ method: 'poll', body: req });
      return next<PollResponse>('poll', OK({ job: null }));
    },
    progress: async (jobId, req) => {
      calls.push({ method: 'progress', jobId, body: req });
      // 既定は「まだ生きていて、押した直後」。走査のやり直しはこの答えを見て続ける
      // （旧契約の null を返すと、代理は安全側に倒して**やり直しを一切しない**）
      return next<ProgressResponse>('progress', OK({ status: 'SCANNING', ageMs: 1_000 }));
    },
    result: async (jobId, req) => {
      calls.push({ method: 'result', jobId, body: req });
      return next('result', OK({}));
    },
    printResult: async (jobId, req) => {
      calls.push({ method: 'printResult', jobId, body: req });
      return next<null>('printResult', OK(null));
    },
    fail: async (jobId, req) => {
      calls.push({ method: 'fail', jobId, body: req });
      return next<null>('fail', OK(null));
    },
  };
  return { api, calls };
}

function fakeTemp() {
  const written: string[] = [];
  let removeAllCalls = 0;
  const temp: TempFiles = {
    dir: '/tmp/fake',
    path: (n) => `/tmp/fake/${n}`,
    write: async (n) => {
      written.push(n);
      return `/tmp/fake/${n}`;
    },
    read: async () => Buffer.alloc(0),
    removeAll: async () => {
      removeAllCalls++;
    },
    sweepStale: async () => 0,
  };
  return { temp, written, removeAllCalls: () => removeAllCalls };
}

type ScanStep = ScanResult | Error;

function fakeScanner(steps: ScanStep[], health: HealthResult = { ok: true, model: 'FAKE MFP' }) {
  const requests: ScanRequest[] = [];
  let i = 0;
  const backend: ScannerBackend = {
    name: 'escl',
    healthCheck: async () => health,
    scan: async (req) => {
      requests.push(req);
      const step = steps[Math.min(i, steps.length - 1)];
      i++;
      if (step instanceof Error) throw step;
      if (!step) throw new Error('no scan step configured');
      return step;
    },
  };
  return { backend, requests };
}

function fakePrinter(behaviour: PrintOutcome | Error = { printed: true }) {
  let calls = 0;
  const requests: Parameters<PrinterBackend['print']>[0][] = [];
  const printer: PrinterBackend = {
    name: 'ipp',
    print: async (req) => {
      calls++;
      requests.push(req);
      if (behaviour instanceof Error) throw behaviour;
      return behaviour;
    },
  };
  return { printer, calls: () => calls, requests };
}

function fakeComposer(behaviour: 'ok' | Error = 'ok') {
  const requests: CopyComposeRequest[] = [];
  const composer: CopyComposer = {
    compose: async (req) => {
      requests.push(req);
      if (behaviour instanceof Error) throw behaviour;
      return {
        data: Buffer.from('annotated-copy'),
        mime: 'image/jpeg',
        imagePath: `/tmp/fake/copy-${requests.length}.jpg`,
      };
    },
  };
  return { composer, requests };
}

function config(overrides: Record<string, string> = {}): AgentConfig {
  return buildConfig(
    {
      API_BASE_URL: 'https://api.recycle-navi.co.jp/api',
      AGENT_ENVIRONMENT: 'production',
      OFFICE_WINDOWS_HOSTNAME: 'TEST-PC',
      SCANNER_AGENT_KEY: 'k',
      SCAN_BACKEND: 'escl',
      SCANNER_URL: 'http://192.168.1.50',
      PRINT_BACKEND: 'none',
      ...overrides,
    },
    { hostname: () => 'TEST-PC', tmpdir: () => '/tmp', platform: () => 'win32' }
  );
}

let clock: number;
beforeEach(() => {
  clock = 1_000_000;
});

function harness(opts: {
  scanner: ReturnType<typeof fakeScanner>;
  printer?: ReturnType<typeof fakePrinter>;
  api?: ReturnType<typeof fakeApi>;
  temp?: ReturnType<typeof fakeTemp>;
  composer?: ReturnType<typeof fakeComposer>;
  cfg?: AgentConfig;
}) {
  const api = opts.api ?? fakeApi();
  const printer = opts.printer ?? fakePrinter();
  const temp = opts.temp ?? fakeTemp();
  const state = createAgentState();
  const slept: number[] = [];
  const cfg = opts.cfg ?? config();
  state.noteHealth({ ok: true, model: 'FAKE MFP' }, clock);
  const runner = createRunner({
    config: cfg,
    api: api.api,
    scanner: opts.scanner.backend,
    printer: printer.printer,
    ...(opts.composer === undefined ? {} : { copyComposer: opts.composer.composer }),
    temp: temp.temp,
    logger: nullLogger,
    state,
    now: () => clock,
    sleep: async (ms) => {
      slept.push(ms);
      clock += ms;
    },
  });
  return { runner, api, printer, temp, state, slept, cfg };
}

const JOB: ScanJob = { id: 77, customerId: 5, customerName: '架空 太郎', side: 'FRONT', printCopy: true };
const GOOD = (): ScanResult => ({ data: jpegOf(1181, 827), mime: 'image/jpeg' });

function bodyOf(calls: ApiCall[], method: ApiCall['method']): Record<string, unknown> | undefined {
  return calls.find((c) => c.method === method)?.body as Record<string, unknown> | undefined;
}

// ── 1〜13 ──────────────────────────────────────────────────────────────────

describe('1. happy path', () => {
  it('claims, reports progress, uploads, prints, then reports the print result', async () => {
    const h = harness({ scanner: fakeScanner([GOOD()]) });
    await h.runner.run(JOB);

    expect(h.api.calls.map((c) => c.method)).toEqual(['progress', 'result', 'printResult']);
    expect(bodyOf(h.api.calls, 'result')).toMatchObject({ mime: 'image/jpeg' });
    expect(String(bodyOf(h.api.calls, 'result')?.imageBase64)).toBe(jpegOf(1181, 827).toString('base64'));
    expect(bodyOf(h.api.calls, 'printResult')).toEqual({ printed: true });
    expect(h.printer.calls()).toBe(1);
  });

  // 大王の裁定 2026-09-03「只copy」= 紙だけ出して画像はどこにも残さない。
  // 後端も 409 で拒むが、それは二重の守り。**そもそも送らない**ことがこの選択肢の中身。
  it('COPY_ONLY: never uploads the image; the print result closes the job', async () => {
    const h = harness({ scanner: fakeScanner([GOOD()]) });
    await h.runner.run({ ...JOB, mode: 'COPY_ONLY', printCopy: true });

    expect(h.api.calls.map((c) => c.method)).toEqual(['progress', 'printResult']);
    expect(h.api.calls.some((c) => c.method === 'result')).toBe(false);
    expect(bodyOf(h.api.calls, 'printResult')).toEqual({ printed: true });
    expect(h.printer.calls()).toBe(1);
  });

  it('SCAN_ONLY: uploads the image and asks for no paper', async () => {
    const h = harness({ scanner: fakeScanner([GOOD()]) });
    await h.runner.run({ ...JOB, mode: 'SCAN_ONLY', printCopy: false });

    expect(h.api.calls.map((c) => c.method)).toEqual(['progress', 'result', 'printResult']);
    expect(bodyOf(h.api.calls, 'printResult')).toEqual({ printed: false });
    expect(h.printer.calls()).toBe(0);
  });

  // 跨層裁定 3: 保管が先。OCR が早く始まり、印刷が固まってもアップロードを巻き込まない。
  it('uploads BEFORE printing', async () => {
    const order: string[] = [];
    const api = fakeApi();
    const printer: ReturnType<typeof fakePrinter> = (() => {
      let calls = 0;
      return {
        printer: {
          name: 'ipp' as const,
          print: async () => {
            order.push('print');
            calls++;
            return { printed: true };
          },
        },
        calls: () => calls,
      };
    })();
    const wrapped = {
      ...api,
      api: {
        ...api.api,
        result: async (jobId: number, req: { mime: string; imageBase64: string }) => {
          order.push('result');
          return api.api.result(jobId, req);
        },
      },
    };
    const h = harness({ scanner: fakeScanner([GOOD()]), api: wrapped, printer });
    await h.runner.run(JOB);
    expect(order).toEqual(['result', 'print']);
  });

  it('never puts the customer name on the wire or in a temp file name', async () => {
    const h = harness({ scanner: fakeScanner([GOOD()]) });
    await h.runner.run(JOB);
    expect(JSON.stringify(h.api.calls.filter((c) => c.method !== 'result'))).not.toContain('架空');
    expect(h.temp.written.join()).not.toContain('架空');
    expect(h.temp.written).toEqual(['scan-77.jpg']);
  });

  it('prints the annotated copy while uploading the untouched original', async () => {
    const composer = fakeComposer();
    const h = harness({ scanner: fakeScanner([GOOD()]), composer });
    await h.runner.run({ ...JOB, plateNo: '千葉 100 あ 12-34' });

    expect(String(bodyOf(h.api.calls, 'result')?.imageBase64)).toBe(GOOD().data.toString('base64'));
    expect(composer.requests).toHaveLength(1);
    expect(composer.requests[0]).toMatchObject({
      imagePath: '/tmp/fake/scan-77.jpg',
      outputPath: '/tmp/fake/copy-77.jpg',
      capturedAtMs: 1_000_000,
      plateNo: '千葉 100 あ 12-34',
    });
    expect(JSON.stringify(composer.requests[0])).not.toContain('架空 太郎');
    expect(h.printer.requests[0]).toMatchObject({
      data: Buffer.from('annotated-copy'),
      imagePath: '/tmp/fake/copy-1.jpg',
    });
  });

  it('does not compose anything for SCAN_ONLY', async () => {
    const composer = fakeComposer();
    const h = harness({ scanner: fakeScanner([GOOD()]), composer });
    await h.runner.run({ ...JOB, mode: 'SCAN_ONLY', printCopy: false });
    expect(composer.requests).toHaveLength(0);
    expect(h.printer.calls()).toBe(0);
  });

  it('reports a copy preparation failure without undoing the uploaded scan', async () => {
    const composer = fakeComposer(new Error('drawing failed'));
    const h = harness({ scanner: fakeScanner([GOOD()]), composer });
    await h.runner.run(JOB);

    expect(h.api.calls.map((c) => c.method)).toEqual(['progress', 'result', 'printResult']);
    expect(bodyOf(h.api.calls, 'printResult')).toMatchObject({ printed: false });
    expect(String(bodyOf(h.api.calls, 'printResult')?.printError)).toContain('copy preparation');
    expect(h.api.calls.some((c) => c.method === 'fail')).toBe(false);
    expect(h.printer.calls()).toBe(0);
  });
});

describe('2. scanner busy twice, then success', () => {
  it('retries with 2s then 4s and sends exactly one result, no fail', async () => {
    const busy = Object.assign(new Error('busy'), { code: 'scanner_busy', retryable: true });
    const h = harness({ scanner: fakeScanner([busy, busy, GOOD()]) });
    await h.runner.run(JOB);
    expect(h.slept).toEqual([2000, 4000]);
    expect(h.api.calls.filter((c) => c.method === 'result')).toHaveLength(1);
    expect(h.api.calls.some((c) => c.method === 'fail')).toBe(false);
  });
});

describe('3. scan budget exhausted', () => {
  it('読めないまま終わる便は result を1つも送らない', async () => {
    const busy = Object.assign(new Error('busy'), { code: 'scanner_busy', retryable: true });
    const h = harness({ scanner: fakeScanner([busy]) });
    await h.runner.run(JOB);
    expect(h.api.calls.some((c) => c.method === 'result')).toBe(false);
    const fail = bodyOf(h.api.calls, 'fail');
    // ⚠️ 2026-09-04 以降、**先に尽きるのは鮮度(40s)であって予算(110s)ではない**。
    //    複合機が塞がり続ける便は scan_too_late で終わる —— これは意図した順序で、
    //    「110 秒粘ってから撮る」を残しておくと、そのとき台に居るのは次の客の証件になる。
    expect(String(fail?.error)).toMatch(/scan_too_late|scan_timeout|deadline_exceeded|scanner_busy/);
  });

  it('stops retrying once the budget is gone', async () => {
    const busy = Object.assign(new Error('busy'), { code: 'scanner_busy', retryable: true });
    const scanner = fakeScanner([busy]);
    const h = harness({ scanner });
    await h.runner.run(JOB);
    // 110s 予算 / 2+4+8+8… なので有限回で止まる
    expect(scanner.requests.length).toBeLessThan(30);
    expect(scanner.requests.length).toBeGreaterThan(1);
  });
});

describe('4. upload 5xx then success', () => {
  it('retries and ends with exactly one successful result', async () => {
    const api = fakeApi({ result: [HTTP(500, true), OK({})] });
    const h = harness({ scanner: fakeScanner([GOOD()]), api });
    await h.runner.run(JOB);
    expect(h.api.calls.filter((c) => c.method === 'result')).toHaveLength(2);
    expect(h.api.calls.some((c) => c.method === 'fail')).toBe(false);
    expect(h.api.calls.some((c) => c.method === 'printResult')).toBe(true);
  });

  it('does not abandon a successful scan even when the job budget is long gone', async () => {
    const api = fakeApi({ result: [HTTP(503, true), HTTP(503, true), OK({})] });
    const h = harness({ scanner: fakeScanner([GOOD()]), api });
    clock += 10 * 60 * 1000; // サーバ側の期限もとうに過ぎている
    await h.runner.run(JOB);
    expect(h.api.calls.filter((c) => c.method === 'result')).toHaveLength(3);
  });

  it('stops on 410 (job cancelled) without printing or failing', async () => {
    const api = fakeApi({ result: [HTTP(410, false)] });
    const h = harness({ scanner: fakeScanner([GOOD()]), api });
    await h.runner.run(JOB);
    expect(h.printer.calls()).toBe(0);
    expect(h.api.calls.some((c) => c.method === 'printResult')).toBe(false);
    expect(h.api.calls.some((c) => c.method === 'fail')).toBe(false);
  });
});

describe('5. printing throws', () => {
  // これが要。紙が出ないことで**画像の保管を失わない**。
  it('still uploads and reports printed:false with printError', async () => {
    const printer = fakePrinter(new Error('printer exploded'));
    const h = harness({ scanner: fakeScanner([GOOD()]), printer });
    await h.runner.run(JOB);

    expect(h.api.calls.some((c) => c.method === 'result')).toBe(true);
    const body = bodyOf(h.api.calls, 'printResult');
    expect(body?.printed).toBe(false);
    expect(typeof body?.printError).toBe('string');
    expect(h.api.calls.some((c) => c.method === 'fail')).toBe(false);
  });

  it('reports a backend that returns printed:false the same way', async () => {
    const printer = fakePrinter({ printed: false, printError: 'ipp 0x0506 not-accepting-jobs' });
    const h = harness({ scanner: fakeScanner([GOOD()]), printer });
    await h.runner.run(JOB);
    expect(bodyOf(h.api.calls, 'printResult')).toEqual({
      printed: false,
      printError: 'ipp 0x0506 not-accepting-jobs',
    });
  });
});

describe('6. printCopy:false', () => {
  // 「コピーが失敗した」と「コピーを頼まれていない」を前端は printError の有無で見分ける。
  // だから **キーそのものが無い**ことを見る（falsy では足りない）。
  it('sends printed:false with the printError key ABSENT', async () => {
    const h = harness({ scanner: fakeScanner([GOOD()]) });
    await h.runner.run({ ...JOB, printCopy: false });
    const body = bodyOf(h.api.calls, 'printResult');
    expect(body).toEqual({ printed: false });
    expect(body && 'printError' in body).toBe(false);
    expect(h.printer.calls()).toBe(0);
  });

  /**
   * 🔴 **鮮度が予算を支配する（2026-09-04 の設計変更）。**
   *
   * 以前ここは「印刷を頼まない便は、その 25 秒ぶん長く走査を粘れる」を固定していた。
   * いまは**どちらの便も鮮度(40 秒)で頭打ち**になる —— 粘る理由（紙を出すかどうか）は、
   * 止める理由（原稿台の中身がもう入れ替わっているかもしれない）と何の関係も無いからだ。
   *
   * 予算の付け替え自体は残っている（アップロード等はその恩恵を受ける）が、
   * **走査だけは鮮度が天井**。この等価性を固定しておかないと、
   * 「SCAN_ONLY のときだけ 65 秒後に撮る」という穴が黙って戻る。
   */
  it('印刷の取り分は走査の粘りを伸ばさない — 鮮度が両方の天井', async () => {
    const busy = Object.assign(new Error('busy'), { code: 'scanner_busy', retryable: true });
    const withCopy = harness({ scanner: fakeScanner([busy]) });
    await withCopy.runner.run(JOB);
    const withCopyAttempts = withCopy.slept.reduce((a, b) => a + b, 0);

    clock = 1_000_000;
    const withoutCopy = harness({ scanner: fakeScanner([busy]) });
    await withoutCopy.runner.run({ ...JOB, printCopy: false });
    const withoutCopyAttempts = withoutCopy.slept.reduce((a, b) => a + b, 0);

    expect(withoutCopyAttempts).toBe(withCopyAttempts);
  });
});

describe('7. non-retryable scan error', () => {
  it('fails immediately without retrying', async () => {
    const notFound = Object.assign(new Error('gone'), { code: 'scanner_not_found', retryable: false });
    const scanner = fakeScanner([notFound]);
    const h = harness({ scanner });
    await h.runner.run(JOB);
    expect(scanner.requests).toHaveLength(1);
    expect(h.slept).toEqual([]);
    expect(String(bodyOf(h.api.calls, 'fail')?.error)).toContain('scanner_not_found');
  });

  it('classifies an unknown throw rather than crashing the loop', async () => {
    const h = harness({ scanner: fakeScanner([new Error('kaboom')]) });
    await expect(h.runner.run(JOB)).resolves.toBeUndefined();
    expect(h.api.calls.some((c) => c.method === 'fail')).toBe(true);
  });
});

describe('8. a job arrives while one is in flight', () => {
  it('fails the second with agent_busy and leaves the first alone', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const api = fakeApi();
    const scanner: ScannerBackend = {
      name: 'escl',
      healthCheck: async () => ({ ok: true }),
      scan: async () => {
        await gate;
        return GOOD();
      },
    };
    const state = createAgentState();
    state.noteHealth({ ok: true }, clock);
    const runner = createRunner({
      config: config(),
      api: api.api,
      scanner,
      printer: fakePrinter().printer,
      temp: fakeTemp().temp,
      logger: nullLogger,
      state,
      now: () => clock,
      sleep: async () => {},
    });

    const first = runner.run(JOB);
    await runner.run({ ...JOB, id: 78 });

    const failCall = api.calls.find((c) => c.method === 'fail');
    expect(failCall?.jobId).toBe(78);
    expect(String((failCall?.body as { error: string }).error)).toContain('agent_busy');

    release();
    await first;
    expect(api.calls.filter((c) => c.method === 'result')).toHaveLength(1);
    expect(api.calls.find((c) => c.method === 'result')?.jobId).toBe(77);
  });
});

describe('9. region not honoured', () => {
  it('fails when the returned image is outside ±20% of the requested size', async () => {
    // 全面スキャン相当（機器が ScanRegion を無視した）
    const h = harness({ scanner: fakeScanner([{ data: jpegOf(2480, 3508), mime: 'image/jpeg' }]) });
    await h.runner.run(JOB);
    expect(String(bodyOf(h.api.calls, 'fail')?.error)).toContain('region_not_honored');
    expect(h.api.calls.some((c) => c.method === 'result')).toBe(false);
  });

  it('accepts a small deviation', async () => {
    const h = harness({ scanner: fakeScanner([{ data: jpegOf(1200, 840), mime: 'image/jpeg' }]) });
    await h.runner.run(JOB);
    expect(h.api.calls.some((c) => c.method === 'result')).toBe(true);
  });

  it('rejects something that is not a JPEG at all', async () => {
    const bmp = Buffer.concat([Buffer.from('BM', 'ascii'), Buffer.alloc(200)]);
    const h = harness({ scanner: fakeScanner([{ data: bmp, mime: 'image/jpeg' }]) });
    await h.runner.run(JOB);
    expect(String(bodyOf(h.api.calls, 'fail')?.error)).toContain('invalid_image');
  });
});

describe('10. oversize image', () => {
  it('re-scans once at the fallback dpi and succeeds', async () => {
    const big = { data: jpegOf(1181, 827, 3_000_000), mime: 'image/jpeg' };
    const small = { data: jpegOf(787, 551, 1000), mime: 'image/jpeg' };
    const scanner = fakeScanner([big, small]);
    const h = harness({ scanner });
    await h.runner.run(JOB);

    expect(scanner.requests.map((r) => r.dpi)).toEqual([300, 200]);
    expect(h.api.calls.filter((c) => c.method === 'result')).toHaveLength(1);
    expect(h.api.calls.some((c) => c.method === 'fail')).toBe(false);
  });

  it('gives up when even the fallback dpi is too large', async () => {
    const big = { data: jpegOf(1181, 827, 3_000_000), mime: 'image/jpeg' };
    const stillBig = { data: jpegOf(787, 551, 2_900_000), mime: 'image/jpeg' };
    const h = harness({ scanner: fakeScanner([big, stillBig]) });
    await h.runner.run(JOB);
    expect(String(bodyOf(h.api.calls, 'fail')?.error)).toContain('image_too_large');
  });
});

describe('11. temp files are always cleaned up', () => {
  it('on success', async () => {
    const temp = fakeTemp();
    const h = harness({ scanner: fakeScanner([GOOD()]), temp });
    await h.runner.run(JOB);
    expect(temp.removeAllCalls()).toBe(1);
  });

  it('on a failed scan', async () => {
    const temp = fakeTemp();
    const notFound = Object.assign(new Error('x'), { code: 'scanner_not_found', retryable: false });
    const h = harness({ scanner: fakeScanner([notFound]), temp });
    await h.runner.run(JOB);
    expect(temp.removeAllCalls()).toBe(1);
  });

  it('when something throws unexpectedly', async () => {
    const temp = fakeTemp();
    const api = fakeApi();
    const exploding: ApiClient = {
      ...api.api,
      result: async () => {
        throw new Error('unexpected');
      },
    };
    const state = createAgentState();
    state.noteHealth({ ok: true }, clock);
    const runner = createRunner({
      config: config(),
      api: exploding,
      scanner: fakeScanner([GOOD()]).backend,
      printer: fakePrinter().printer,
      temp: temp.temp,
      logger: nullLogger,
      state,
      now: () => clock,
      sleep: async () => {},
    });
    await runner.run(JOB);
    expect(temp.removeAllCalls()).toBe(1);
  });

  it('releases the busy flag on every exit path', async () => {
    const notFound = Object.assign(new Error('x'), { code: 'scanner_not_found', retryable: false });
    const h = harness({ scanner: fakeScanner([notFound]) });
    await h.runner.run(JOB);
    expect(h.state.isBusy()).toBe(false);
  });
});

describe('12. scannerStatus transitions READY -> BUSY -> READY', () => {
  it('reports BUSY on the polls that happen during a job', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const api = fakeApi({ poll: [OK({ job: JOB }), OK({ job: null }), OK({ job: null })] });
    const scanner: ScannerBackend = {
      name: 'escl',
      healthCheck: async () => ({ ok: true, model: 'FAKE MFP' }),
      scan: async () => {
        await gate;
        return GOOD();
      },
    };
    const state = createAgentState();
    const cfg = config();
    const runner = createRunner({
      config: cfg,
      api: api.api,
      scanner,
      printer: fakePrinter().printer,
      temp: fakeTemp().temp,
      logger: nullLogger,
      state,
      now: () => clock,
      sleep: async () => {},
    });
    const loop = createPollLoop({
      config: cfg,
      api: api.api,
      scanner,
      runner,
      state,
      logger: nullLogger,
      now: () => clock,
      sleep: async () => {},
    });

    await loop.healthTick();
    const started = loop.tick(); // ここで job を受け取り、runner が走り始める
    await started;
    const statuses = () =>
      api.calls
        .filter((c) => c.method === 'poll')
        .map((c) => (c.body as { scannerStatus: ScannerStatus }).scannerStatus);
    expect(statuses()[0]).toBe('READY');

    await loop.tick(); // 仕事中の心跳
    expect(statuses()[1]).toBe('BUSY');

    release();
    await loop.drain();
    await loop.tick();
    expect(statuses()[2]).toBe('READY');
  });

  it('reports ERROR when the health check has not succeeded recently', async () => {
    const api = fakeApi();
    const scanner: ScannerBackend = {
      name: 'escl',
      healthCheck: async () => ({ ok: false, detail: 'state=Down' }),
      scan: async () => GOOD(),
    };
    const state = createAgentState();
    const cfg = config();
    const loop = createPollLoop({
      config: cfg,
      api: api.api,
      scanner,
      runner: createRunner({
        config: cfg,
        api: api.api,
        scanner,
        printer: fakePrinter().printer,
        temp: fakeTemp().temp,
        logger: nullLogger,
        state,
        now: () => clock,
        sleep: async () => {},
      }),
      state,
      logger: nullLogger,
      now: () => clock,
      sleep: async () => {},
    });
    await loop.healthTick();
    await loop.tick();
    expect((api.calls[0]?.body as { scannerStatus: ScannerStatus }).scannerStatus).toBe('ERROR');
  });

  it('goes back to ERROR when the last good health check ages out', async () => {
    const state = createAgentState();
    state.noteHealth({ ok: true }, clock);
    expect(state.scannerStatus(clock)).toBe('READY');
    expect(state.scannerStatus(clock + 59_000)).toBe('READY');
    expect(state.scannerStatus(clock + 61_000)).toBe('ERROR');
  });
});

describe('13. OFFLINE is never sent', () => {
  // オフラインは「poll が届いていない」というサーバ側の推論。
  // poll できている代理は定義上オフラインではないので、送る側の語彙に無い。
  it('is not part of the status vocabulary at all', () => {
    expect(SCANNER_STATUSES).toEqual(['READY', 'BUSY', 'ERROR']);
    expect((SCANNER_STATUSES as readonly string[]).includes('OFFLINE')).toBe(false);
  });

  it('never appears in any poll payload, in any state', async () => {
    const api = fakeApi({ poll: [OK({ job: JOB }), OK({ job: null }), OK({ job: null })] });
    const scanner: ScannerBackend = {
      name: 'escl',
      healthCheck: async () => ({ ok: false, detail: 'unreachable' }),
      scan: async () => {
        throw Object.assign(new Error('x'), { code: 'scanner_unreachable', retryable: true });
      },
    };
    const state = createAgentState();
    const cfg = config();
    const runner = createRunner({
      config: cfg,
      api: api.api,
      scanner,
      printer: fakePrinter().printer,
      temp: fakeTemp().temp,
      logger: nullLogger,
      state,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
    });
    const loop = createPollLoop({
      config: cfg,
      api: api.api,
      scanner,
      runner,
      state,
      logger: nullLogger,
      now: () => clock,
      sleep: async () => {},
    });
    await loop.healthTick();
    await loop.tick();
    await loop.drain();
    await loop.tick();
    await loop.tick();

    const payloads = api.calls.filter((c) => c.method === 'poll').map((c) => JSON.stringify(c.body));
    expect(payloads.length).toBeGreaterThan(0);
    expect(payloads.join()).not.toContain('OFFLINE');
  });
});

// ── ループの周辺（心跳の間隔と job の受け取り） ─────────────────────────────

describe('poll loop', () => {
  it('slows down while a job is running (heartbeat cadence)', async () => {
    const cfg = config();
    const state = createAgentState();
    state.noteHealth({ ok: true }, clock);
    const api = fakeApi();
    const loop = createPollLoop({
      config: cfg,
      api: api.api,
      scanner: fakeScanner([GOOD()]).backend,
      runner: { run: async () => {} },
      state,
      logger: nullLogger,
      now: () => clock,
      sleep: async () => {},
    });
    expect(loop.intervalMs()).toBe(cfg.pollIntervalMs);
    state.setBusy(true);
    expect(loop.intervalMs()).toBe(cfg.pollIntervalBusyMs);
  });

  it('ignores a malformed job instead of crashing', async () => {
    const api = fakeApi({ poll: [OK({ job: { id: 0, side: 'SIDEWAYS' } as unknown as ScanJob })] });
    const cfg = config();
    const state = createAgentState();
    state.noteHealth({ ok: true }, clock);
    let ran = 0;
    const loop = createPollLoop({
      config: cfg,
      api: api.api,
      scanner: fakeScanner([GOOD()]).backend,
      runner: {
        run: async () => {
          ran++;
        },
      },
      state,
      logger: nullLogger,
      now: () => clock,
      sleep: async () => {},
    });
    await loop.tick();
    await loop.drain();
    expect(ran).toBe(0);
  });

  // 無人 PC ではログが唯一の手掛かり。回線が死んでいる日に一行も出ないと、
  // 運用日誌の「ERROR が無いこと」が「何も動いていないこと」と区別できなくなる。
  it('says out loud that polling is failing — once, then every 5 minutes', async () => {
    const api = fakeApi({ poll: [HTTP(0, true), HTTP(0, true), HTTP(0, true)] });
    const logs: Array<{ level: string; msg: string }> = [];
    const cfg = config();
    const state = createAgentState();
    const loop = createPollLoop({
      config: cfg,
      api: api.api,
      scanner: fakeScanner([GOOD()]).backend,
      runner: { run: async () => {} },
      state,
      logger: {
        ...nullLogger,
        warn: (msg) => logs.push({ level: 'warn', msg }),
        info: (msg) => logs.push({ level: 'info', msg }),
      },
      now: () => clock,
      sleep: async () => {},
    });

    await loop.tick();
    await loop.tick();
    expect(logs.filter((l) => l.msg === 'poll_failing')).toHaveLength(1);

    clock += 5 * 60 * 1000 + 1;
    await loop.tick();
    expect(logs.filter((l) => l.msg === 'poll_failing')).toHaveLength(2);
  });

  it('records the recovery too, so the outage has both ends in the log', async () => {
    const api = fakeApi({ poll: [HTTP(0, true), OK({ job: null })] });
    const logs: string[] = [];
    const cfg = config();
    const state = createAgentState();
    const loop = createPollLoop({
      config: cfg,
      api: api.api,
      scanner: fakeScanner([GOOD()]).backend,
      runner: { run: async () => {} },
      state,
      logger: { ...nullLogger, warn: (m) => logs.push(m), info: (m) => logs.push(m) },
      now: () => clock,
      sleep: async () => {},
    });
    await loop.tick();
    await loop.tick();
    expect(logs).toEqual(['poll_failing', 'poll_recovered']);
  });

  it('says why polling fails, not only that it fails', async () => {
    const api = fakeApi({ poll: [{ ok: false, status: 0, kind: 'network', retryable: true, body: 'getaddrinfo ENOTFOUND api.recycle-navi.co.jp' }] });
    const seen: Array<Record<string, unknown> | undefined> = [];
    const loop = createPollLoop({
      config: config(), api: api.api, scanner: fakeScanner([GOOD()]).backend, runner: { run: async () => {} },
      state: createAgentState(), logger: { ...nullLogger, warn: (_m, f) => seen.push(f) }, now: () => clock, sleep: async () => {},
    });
    await loop.tick();
    expect(seen[0]).toMatchObject({ kind: 'network', reason: 'getaddrinfo ENOTFOUND api.recycle-navi.co.jp' });
  });

  // 🔴 これが無いと、鍵が違うだけで 1.5 秒ごとに 403 を本番へ投げ続ける（毎分 40 回・無限）。
  //    しかもログは5分に1行へ間引いてあるので、静かに叩き続ける形になる。
  describe('failure back-off feeds the poll interval', () => {
    function backoffHarness(script: Array<ApiResult<unknown>>) {
      const api = fakeApi({ poll: script });
      const cfg = config();
      const state = createAgentState();
      state.noteHealth({ ok: true }, clock);
      const loop = createPollLoop({
        config: cfg,
        api: api.api,
        scanner: fakeScanner([GOOD()]).backend,
        runner: { run: async () => {} },
        state,
        logger: nullLogger,
        now: () => clock,
        sleep: async () => {},
        random: () => 0.5, // 散らしを中央に固定して比較可能にする
      });
      return { loop, api, cfg, state };
    }

    it('waits 30s after a 403 instead of hammering every 1.5s', async () => {
      const { loop, cfg } = backoffHarness([HTTP(403, false)]);
      expect(loop.intervalMs()).toBe(cfg.pollIntervalMs);
      await loop.tick();
      expect(loop.intervalMs()).toBeGreaterThanOrEqual(FORBIDDEN_POLL_BACKOFF_MS);
    });

    it('escalates 1.5 -> 3 -> 6 -> 12 -> 30s over consecutive network failures', async () => {
      const { loop } = backoffHarness([HTTP(0, true)]);
      const seen: number[] = [];
      for (let i = 0; i < 5; i++) {
        await loop.tick();
        seen.push(loop.intervalMs());
      }
      expect(seen).toEqual([1500, 3000, 6000, 12000, 30000]);
    });

    it('holds at the 30s cap and does not grow without bound', async () => {
      const { loop } = backoffHarness([HTTP(500, true)]);
      for (let i = 0; i < 12; i++) await loop.tick();
      expect(loop.intervalMs()).toBe(30000);
    });

    it('honours Retry-After on 429 rather than its own rung', async () => {
      const { loop } = backoffHarness([
        { ok: false, status: 429, kind: 'http', retryable: true, retryAfterMs: 7000 },
      ]);
      await loop.tick();
      expect(loop.intervalMs()).toBe(7000);
    });

    it('returns to the normal interval after one success', async () => {
      const { loop, cfg } = backoffHarness([HTTP(0, true), HTTP(0, true), OK({ job: null })]);
      await loop.tick();
      await loop.tick();
      expect(loop.intervalMs()).toBe(3000);
      await loop.tick();
      expect(loop.intervalMs()).toBe(cfg.pollIntervalMs);
    });

    it('the back-off outranks the busy heartbeat — nobody is listening anyway', async () => {
      const { loop, cfg, state } = backoffHarness([HTTP(403, false)]);

      // まず「busy なら busy 間隔になる」ことを確かめる。
      // これを踏まないと、次の行が本当に *busy に勝った* のか
      // 単に busy でなかっただけなのかが区別できない。
      state.setBusy(true);
      expect(loop.intervalMs()).toBe(cfg.pollIntervalBusyMs);

      // その busy のまま 403 を食う → バックオフが busy 間隔を上書きする
      await loop.tick();
      expect(state.isBusy()).toBe(true);
      expect(loop.intervalMs()).toBe(FORBIDDEN_POLL_BACKOFF_MS);
      expect(loop.intervalMs()).not.toBe(cfg.pollIntervalBusyMs);
    });

    it('records the next interval in the log line so an operator can see the throttle', async () => {
      const api = fakeApi({ poll: [HTTP(403, false)] });
      const fields: Array<Record<string, unknown> | undefined> = [];
      const cfg = config();
      const state = createAgentState();
      const loop = createPollLoop({
        config: cfg,
        api: api.api,
        scanner: fakeScanner([GOOD()]).backend,
        runner: { run: async () => {} },
        state,
        logger: { ...nullLogger, warn: (_m, f) => fields.push(f) },
        now: () => clock,
        sleep: async () => {},
      });
      await loop.tick();
      expect(fields[0]?.nextPollInMs).toBe(FORBIDDEN_POLL_BACKOFF_MS);
    });
  });

  // WIA の機器列挙は PowerShell を起こす。Transfer() の最中に重ねると CPU を食い合い、
  // 同じ機器へ 2 つの WIA セッションを開きに行くことになる。
  it('skips the expensive health probe while a job is running', async () => {
    const seen: Array<boolean | undefined> = [];
    const cfg = config();
    const state = createAgentState();
    const scanner: ScannerBackend = {
      name: 'wia',
      healthCheck: async (opts) => {
        seen.push(opts?.skipExpensive);
        return { ok: true };
      },
      scan: async () => GOOD(),
    };
    const loop = createPollLoop({
      config: cfg,
      api: fakeApi().api,
      scanner,
      runner: { run: async () => {} },
      state,
      logger: nullLogger,
      now: () => clock,
      sleep: async () => {},
    });
    await loop.healthTick();
    state.setBusy(true);
    await loop.healthTick();
    expect(seen).toEqual([false, true]);
  });

  it('carries the agent id, version and scanner model in the poll payload', async () => {
    const api = fakeApi();
    const cfg = config();
    const state = createAgentState();
    const scanner = fakeScanner([GOOD()]);
    const loop = createPollLoop({
      config: cfg,
      api: api.api,
      scanner: scanner.backend,
      runner: { run: async () => {} },
      state,
      logger: nullLogger,
      now: () => clock,
      sleep: async () => {},
    });
    await loop.healthTick();
    await loop.tick();
    expect(api.calls[0]?.body).toMatchObject({
      agentId: 'TEST-PC',
      scannerStatus: 'READY',
      scannerModel: 'FAKE MFP',
    });
    expect(typeof (api.calls[0]?.body as { agentVersion: string }).agentVersion).toBe('string');
  });
});

// ── 14. 領域を無視する機器（全面が返る）を切り出しで救う ────────────────────

describe('16. やり直す前に「まだこの依頼か・まだ新しいか」を問う', () => {
  /**
   * 🔴 走査は「押した瞬間」に縛られていなかった。複合機が塞がっていると 2/4/8 秒おきに
   * **物理走査をやり直し続ける**（予算 110 秒）。その間に証件は返却され、次の客の証件が
   * 台へ載る —— 遅れて成功した走査は**別人の免許証をこの顧客の写しとして**保管する。
   * 人が「中止」を押しても代理には届かない（取消は行を書き替えるだけ）ので同じ結末になる。
   *
   * ⚠️ **1 回目は問わない**（poll 直後で構造的に新しい）。危ないのはやり直しの側だけ。
   */
  const BUSY = () => new AgentError('scanner_busy', 'device busy');

  /** progress の答えを差し替える。1 回目の走査は必ず失敗させ、やり直しへ入れる */
  function harnessWithProgress(progressResults: Array<ApiResult<unknown>>) {
    const api = fakeApi({ progress: progressResults });
    return harness({ scanner: fakeScanner([BUSY(), GOOD()]), api });
  }

  it('取り消された依頼のためには原稿台を読まない', async () => {
    const h = harnessWithProgress([OK({ status: 'CANCELLED', ageMs: 5_000 })]);
    await h.runner.run(JOB);

    expect(h.api.calls.some((c) => c.method === 'result')).toBe(false);
    const error = String(bodyOf(h.api.calls, 'fail')?.error);
    expect(error).toContain('job_no_longer_current');
    expect(error).toContain('CANCELLED');
  });

  it('失効した依頼も同じ（EXPIRED）', async () => {
    const h = harnessWithProgress([OK({ status: 'EXPIRED', ageMs: 200_000 })]);
    await h.runner.run(JOB);
    expect(String(bodyOf(h.api.calls, 'fail')?.error)).toContain('job_no_longer_current');
  });

  it('依頼ごと消えていても読まない（顧客削除など）', async () => {
    const h = harnessWithProgress([OK({ status: 'GONE', ageMs: 0 })]);
    await h.runner.run(JOB);
    expect(String(bodyOf(h.api.calls, 'fail')?.error)).toContain('job_no_longer_current');
  });

  it('押してから経ちすぎた便は scan_too_late で捨てる（台の中身が入れ替わっている）', async () => {
    const h = harnessWithProgress([OK({ status: 'SCANNING', ageMs: 41_000 })]);
    await h.runner.run(JOB);

    expect(h.api.calls.some((c) => c.method === 'result')).toBe(false);
    const error = String(bodyOf(h.api.calls, 'fail')?.error);
    expect(error).toContain('scan_too_late');
    expect(error).toContain('41s');
  });

  it('しきい値の内側なら、いつもどおりやり直して成功する', async () => {
    const h = harnessWithProgress([OK({ status: 'SCANNING', ageMs: 39_000 })]);
    await h.runner.run(JOB);

    expect(h.api.calls.some((c) => c.method === 'fail')).toBe(false);
    expect(h.api.calls.filter((c) => c.method === 'result')).toHaveLength(1);
  });

  it('🔴 確認が取れないときは読まない（判断の向きが他と逆なのは意図的）', async () => {
    // サーバが答えない・古いサーバが本文を返さない・形が違う —— 全部「読まない」へ倒す。
    // 読んだ結果の誤りは誰も気づけない事故、読まなかった結果は押し直せば済む失敗。
    const h = harnessWithProgress([HTTP(500, false)]);
    await h.runner.run(JOB);

    expect(h.api.calls.some((c) => c.method === 'result')).toBe(false);
    expect(String(bodyOf(h.api.calls, 'fail')?.error)).toContain('unconfirmed');
  });

  /**
   * 🔴 **1 回の走査の内部にも待ちがある。** eSCL は ScanJobs の 503 を 10 回、
   * NextDocument の 503 を 30 回、1 秒おきに待つ（合計 ~40 秒）。予算(110 秒)を
   * そのまま機器へ渡すと、**1 回目の走査が内部で 40 秒待ってから撮る**ことができ、
   * その便は再確認の門を一度も通らない。だから機器へ渡すのは鮮度の残りを上限にした
   * 子予算にする（escl の待ちループが `deadline.remaining()` を見ているので効く）。
   */
  it('機器へ渡す予算は鮮度で頭打ちになる（内部の待ちも切れる）', async () => {
    const seen: number[] = [];
    const scanner: ScannerBackend = {
      name: 'escl',
      healthCheck: async () => ({ ok: true, model: 'FAKE MFP' }),
      scan: async (req) => {
        seen.push(req.deadline.totalMs);
        return GOOD();
      },
    };
    const h = harness({ scanner: { backend: scanner, requests: [] } });
    await h.runner.run(JOB);

    expect(seen).toHaveLength(1);
    // 走査予算 110s ではなく鮮度 40s が渡っている
    expect(seen[0]).toBeLessThanOrEqual(40_000);
    expect(seen[0]).toBeGreaterThan(30_000);
  });

  it('鮮度を使い切ったら、機器を二度と触らずに scan_too_late で終わる', async () => {
    let calls = 0;
    const scanner: ScannerBackend = {
      name: 'escl',
      healthCheck: async () => ({ ok: true, model: 'FAKE MFP' }),
      scan: async () => {
        calls++;
        clock += 41_000; // 走査そのものが長引いた（機器内部の待ち）
        throw new AgentError('scanner_busy', 'device busy');
      },
    };
    const h = harness({ scanner: { backend: scanner, requests: [] } });
    await h.runner.run(JOB);

    expect(calls).toBe(1); // 2 回目は機器へ行かない
    expect(String(bodyOf(h.api.calls, 'fail')?.error)).toContain('scan_too_late');
  });

  it('1 回目の走査では問わない（poll 直後は構造的に新しい）', async () => {
    // progress が「取り消された」と答えても、1 発で成功する便は影響を受けない
    const api = fakeApi({ progress: [OK({ status: 'CANCELLED', ageMs: 0 })] });
    const h = harness({ scanner: fakeScanner([GOOD()]), api });
    await h.runner.run(JOB);

    expect(h.api.calls.some((c) => c.method === 'fail')).toBe(false);
    expect(h.api.calls.filter((c) => c.method === 'result')).toHaveLength(1);
  });
});

describe('15. 原稿台に何も載っていない（機器が領域を守った経路）', () => {
  /**
   * 🔴 領域を守る機種では `honorOrCrop` が素通しするので、**切り出し経路に一度も入らない**。
   * ここに検査が無いと、空の台が「正しい寸法の白紙」として保管され、
   * 顧客が写し済みになり、OCR の空振りは「登録は終わっています」に見える。
   *
   * ⚠️ 既存の GOOD() は SOF0 だけの偽 JPEG（画素が無い）なので decode できず、
   *    この判定を一度も通らない。だから**本物の画素を持つ絵**で試験する。
   */
  const REGION = { SCAN_REGION_MM: '0,0,34,24' }; // 300dpi → 402x283。試験を軽く保つため小さく

  /** 領域が守られた寸法（402x283）の絵。札を置くか置かないかだけが違う。 */
  function honoredScan(withCard: boolean): ScanResult {
    const page = canvas(402, 283);
    if (withCard) drawCard(page, { x: 20, y: 40, w: 285, h: 180, photo: 'left' });
    return { data: toJpeg(page), mime: 'image/jpeg' };
  }

  it('白紙は card_not_found で落ちる。1 バイトも保管しない', async () => {
    const h = harness({
      scanner: fakeScanner([honoredScan(false)]),
      cfg: config(REGION),
    });
    await h.runner.run(JOB);

    expect(h.api.calls.some((c) => c.method === 'result')).toBe(false);
    expect(String(bodyOf(h.api.calls, 'fail')?.error)).toContain('card_not_found');
  });

  it('白紙のときは紙も出さない（複合機に空の紙を吐かせない）', async () => {
    const printer = fakePrinter({ printed: true });
    const h = harness({
      scanner: fakeScanner([honoredScan(false)]),
      printer,
      cfg: config(REGION),
    });
    await h.runner.run(JOB);
    expect(printer.calls()).toBe(0);
  });

  it('札が載っていれば素通しする（寸法が合っているので画像に触らない）', async () => {
    const scan = honoredScan(true);
    const h = harness({ scanner: fakeScanner([scan]), cfg: config(REGION) });
    await h.runner.run(JOB);

    expect(h.api.calls.some((c) => c.method === 'fail')).toBe(false);
    const out = Buffer.from(String(bodyOf(h.api.calls, 'result')?.imageBase64), 'base64');
    expect(out.equals(scan.data)).toBe(true);
  });

  it('比率が崩れた札は突き返さない（現場を止めるほうが害が大きい）', async () => {
    // 端が切れて 2.4:1 になった札。ID-1 の ±25% を外れるが「台の上に何か在る」ので通す。
    const page = canvas(402, 283);
    drawCard(page, { x: 10, y: 60, w: 340, h: 140, photo: 'left' });
    const h = harness({
      scanner: fakeScanner([{ data: toJpeg(page), mime: 'image/jpeg' }]),
      cfg: config(REGION),
    });
    await h.runner.run(JOB);

    expect(h.api.calls.some((c) => c.method === 'fail')).toBe(false);
    expect(h.api.calls.filter((c) => c.method === 'result')).toHaveLength(1);
  });

  it('画素を持たない JPEG は通す（判定できないことを「無い」と言わない）', async () => {
    // GOOD() は SOF0 だけの偽 JPEG。decode できないので判定を保留して先へ進む。
    const h = harness({ scanner: fakeScanner([GOOD()]) });
    await h.runner.run(JOB);
    expect(h.api.calls.some((c) => c.method === 'fail')).toBe(false);
    expect(h.api.calls.filter((c) => c.method === 'result')).toHaveLength(1);
  });
});

describe('14. the device ignores ScanRegion', () => {
  const uploaded = (calls: ApiCall[]): Buffer =>
    Buffer.from(String(bodyOf(calls, 'result')?.imageBase64), 'base64');

  it('crops the card out of the full bed and uploads that, instead of failing', async () => {
    const { page } = fullBedPage({ photo: 'upper' });
    const scan = toJpeg(page);
    const h = harness({
      scanner: fakeScanner([{ data: scan, mime: 'image/jpeg', platenWidthMm: 216 }]),
    });
    await h.runner.run(JOB);

    expect(h.api.calls.some((c) => c.method === 'fail')).toBe(false);
    expect(h.api.calls.filter((c) => c.method === 'result')).toHaveLength(1);

    const out = uploaded(h.api.calls);
    expect(out.length).toBeLessThan(scan.length);
    const info = parseJpegInfo(out);
    expect(info.width).toBeGreaterThan(info.height); // 横向きに立っている
    expect(info.width).toBeLessThan(page.height); // 全面ではない
  });

  it('prints the same cropped bytes it uploaded (paper follows the file)', async () => {
    const { page } = fullBedPage();
    const seen: Buffer[] = [];
    const printer = {
      printer: {
        name: 'ipp' as const,
        print: async (req: { data: Buffer }) => {
          seen.push(req.data);
          return { printed: true };
        },
      },
      calls: () => seen.length,
    };
    const h = harness({
      scanner: fakeScanner([{ data: toJpeg(page), mime: 'image/jpeg', platenWidthMm: 216 }]),
      printer,
    });
    await h.runner.run(JOB);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.equals(uploaded(h.api.calls))).toBe(true);
  });

  it('白紙は card_not_found で落ちる — region_not_honored とは名前を分ける', async () => {
    // 白紙 = 札が見つからない。ここで黙って全面を保管すると、
    // 「OCR の精度が悪い」という形で本番に届く（この検査を置いた理由そのもの）。
    //
    // ⚠️ **2 つを同じ名前で報せない。** 「台に何も無い」は人が札を置けば直り、
    //    「機器が領域を守らない」は機器の癖で人には直せない。混ぜると現場が打つ手を誤る。
    const h = harness({
      scanner: fakeScanner([{ data: toJpeg(canvas(400, 520)), mime: 'image/jpeg', platenWidthMm: 216 }]),
    });
    await h.runner.run(JOB);
    expect(h.api.calls.some((c) => c.method === 'result')).toBe(false);
    const error = String(bodyOf(h.api.calls, 'fail')?.error);
    expect(error).toContain('card_not_found');
    expect(error).not.toContain('region_not_honored');
  });

  it('切り出しが信用できないときは今も region_not_honored で落ちる', async () => {
    // 全面が暗い（蓋が開いている・台に大きな黒い物）。何かは在るが札とは言えないので、
    // **保管しない**。card_not_found へ寄せると「札を置けば直る」と誤って伝わる。
    const h = harness({
      scanner: fakeScanner([
        { data: toJpeg(canvas(400, 520, [10, 10, 10])), mime: 'image/jpeg', platenWidthMm: 216 },
      ]),
    });
    await h.runner.run(JOB);
    expect(h.api.calls.some((c) => c.method === 'result')).toBe(false);
    const error = String(bodyOf(h.api.calls, 'fail')?.error);
    expect(error).toContain('region_not_honored');
    expect(error).toContain('box_covers_page');
  });

  it('SCAN_AUTO_CROP=false keeps the old behaviour (fails without trying to crop)', async () => {
    const { page } = fullBedPage();
    const h = harness({
      scanner: fakeScanner([{ data: toJpeg(page), mime: 'image/jpeg', platenWidthMm: 216 }]),
      cfg: config({ SCAN_AUTO_CROP: 'false' }),
    });
    await h.runner.run(JOB);
    expect(h.api.calls.some((c) => c.method === 'result')).toBe(false);
    expect(String(bodyOf(h.api.calls, 'fail')?.error)).toContain('region_not_honored');
  });

  it('does not touch the image when the device DID honour the region', async () => {
    // 要求どおりの寸法。切り出しは走らないので、送るのはスキャナが返したバイトそのもの。
    const page = canvas(1181, 827);
    drawCard(page, { x: 100, y: 100, w: 900, h: 568, photo: 'right' });
    const scan = toJpeg(page);
    const h = harness({ scanner: fakeScanner([{ data: scan, mime: 'image/jpeg', platenWidthMm: 216 }]) });
    await h.runner.run(JOB);
    expect(uploaded(h.api.calls).equals(scan)).toBe(true);
  });

  it('measures the size limit against the cropped image, not the full bed', async () => {
    // 全面は上限超えだが、切り出せば収まる → 低い dpi で撮り直さずに済む。
    const { page } = fullBedPage();
    const scan = toJpeg(page);
    const scanner = fakeScanner([{ data: scan, mime: 'image/jpeg', platenWidthMm: 216 }]);
    const h = harness({ scanner, cfg: config({ SCAN_MAX_BYTES: String(scan.length - 1) }) });
    await h.runner.run(JOB);
    expect(scanner.requests.map((r) => r.dpi)).toEqual([300]);
    expect(h.api.calls.some((c) => c.method === 'result')).toBe(true);
  });
});
