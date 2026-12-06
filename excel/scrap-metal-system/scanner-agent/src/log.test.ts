import { describe, expect, it } from 'vitest';
import { consoleMirrorWanted, createLogger, guardStdio, type LogFs } from './log';

function fakeFs() {
  const files = new Map<string, string>();
  const dirs: string[] = [];
  const removed: string[] = [];
  const fs: LogFs = {
    mkdirSync: (p) => {
      dirs.push(p);
    },
    appendFileSync: (p, data) => {
      files.set(p, (files.get(p) ?? '') + data);
    },
    readdirSync: () => [...files.keys()].map((p) => p.split('/').pop() ?? p),
    unlinkSync: (p) => {
      removed.push(p);
      files.delete(p);
    },
  };
  return { fs, files, dirs, removed };
}

function makeLogger(overrides: Partial<Parameters<typeof createLogger>[0]> = {}) {
  const f = fakeFs();
  const lines: string[] = [];
  const logger = createLogger({
    dir: '/logs',
    level: 'info',
    retentionDays: 30,
    redact: ['SUPER-SECRET-KEY'],
    now: () => new Date('2026-09-03T10:11:12+09:00'),
    fs: f.fs,
    mirror: (l) => lines.push(l),
    ...overrides,
  });
  return { logger, ...f, lines };
}

function parsed(files: Map<string, string>): Record<string, unknown>[] {
  return [...files.values()]
    .join('')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Record<string, unknown>);
}

describe('createLogger', () => {
  it('writes one JSON object per line into a date-named file', () => {
    const { logger, files } = makeLogger();
    logger.info('job_claimed', { jobId: 7 });
    expect([...files.keys()]).toEqual(['/logs/agent-2026-09-03.log']);
    const rows = parsed(files);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ level: 'info', msg: 'job_claimed', jobId: 7 });
    expect(typeof rows[0]?.ts).toBe('string');
  });

  it('mirrors to stdout as well (NSSM captures that separately)', () => {
    const { logger, lines } = makeLogger();
    logger.warn('slow');
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] as string)).toMatchObject({ level: 'warn', msg: 'slow' });
  });

  it('drops messages below the configured level', () => {
    const { logger, files } = makeLogger({ level: 'warn' });
    logger.debug('x');
    logger.info('y');
    logger.warn('z');
    logger.error('w');
    expect(parsed(files).map((r) => r.msg)).toEqual(['z', 'w']);
  });

  // R8: 鍵はログに出さない。config が getter でしか出さないうえ、ここでも防御的に伏せる。
  it('redacts the shared key anywhere it appears', () => {
    const { logger, files } = makeLogger();
    logger.error('auth_failed', { header: 'X-Scanner-Key: SUPER-SECRET-KEY', note: 'SUPER-SECRET-KEY' });
    const dump = [...files.values()].join('');
    expect(dump).not.toContain('SUPER-SECRET-KEY');
    expect(dump).toContain('***');
  });

  // 5.3: customerName は一切記録しない。書こうとしても落とす。
  it('drops customer-name fields even when a caller passes them', () => {
    const { logger, files } = makeLogger();
    logger.info('job_claimed', { jobId: 3, customerId: 42, customerName: '架空 太郎' });
    const dump = [...files.values()].join('');
    expect(dump).not.toContain('架空 太郎');
    expect(dump).not.toContain('customerName');
    expect(dump).toContain('"customerId":42');
  });

  it('serialises an Error into message + stack without throwing', () => {
    const { logger, files } = makeLogger();
    logger.error('boom', { err: new Error('kaput') });
    const rows = parsed(files);
    expect(JSON.stringify(rows[0])).toContain('kaput');
  });

  it('survives a circular structure', () => {
    const { logger, files } = makeLogger();
    const a: Record<string, unknown> = { name: 'a' };
    a.self = a;
    expect(() => logger.info('cycle', { a })).not.toThrow();
    expect(parsed(files)).toHaveLength(1);
  });

  it('never throws when the filesystem does', () => {
    const { fs } = fakeFs();
    const logger = createLogger({
      dir: '/logs',
      level: 'info',
      retentionDays: 30,
      redact: [],
      fs: {
        ...fs,
        appendFileSync: () => {
          throw new Error('EACCES');
        },
      },
      mirror: () => {},
    });
    expect(() => logger.info('x')).not.toThrow();
  });

  // 事務所 PC は営業時間中つけっぱなし。起動時にしか掃除しないと、
  // このプロセスが何週間も動き続ける間**一度も掃除されない**。
  it('prunes again when the date rolls over', () => {
    const f = fakeFs();
    let today = new Date('2026-09-03T10:00:00Z');
    const logger = createLogger({
      dir: '/logs',
      level: 'info',
      retentionDays: 30,
      redact: [],
      now: () => today,
      fs: f.fs,
      mirror: () => {},
    });

    f.files.set('/logs/agent-2026-07-01.log', 'old\n');
    logger.info('before midnight');
    expect(f.removed).toEqual([]); // 同じ日のうちは掃除しない

    today = new Date('2026-09-04T00:00:01Z');
    logger.info('after midnight');
    expect(f.removed).toEqual(['/logs/agent-2026-07-01.log']);
    expect([...f.files.keys()]).toContain('/logs/agent-2026-09-04.log');
  });

  it('prunes log files older than the retention window', () => {
    const { logger, files, removed } = makeLogger();
    files.set('/logs/agent-2026-07-01.log', 'old\n');
    files.set('/logs/agent-2026-09-02.log', 'recent\n');
    files.set('/logs/keep-me.txt', 'not ours\n');
    logger.prune();
    expect(removed).toEqual(['/logs/agent-2026-07-01.log']);
  });
});

describe('consoleMirrorWanted', () => {
  // ログオン時タスクの黒い窓をクリックすると簡易編集の選択で書き込みが止まり、同期書き込みの node ごと止まる
  it('does not write log lines into a visible Windows console', () => {
    expect(consoleMirrorWanted('win32', true, {})).toBe(false);
  });
  it('keeps the mirror for a service (stdout is a file) and on other systems', () => {
    expect(consoleMirrorWanted('win32', false, {})).toBe(true);
    expect(consoleMirrorWanted('darwin', true, {})).toBe(true);
  });
  it('can be turned back on by hand with LOG_CONSOLE=1', () => {
    expect(consoleMirrorWanted('win32', true, { LOG_CONSOLE: '1' })).toBe(true);
  });
});

describe('guardStdio', () => {
  it('keeps the process alive when stdout fails with EPIPE (2026-10-15 crash)', async () => {
    const { EventEmitter } = await import('node:events');
    const out = new EventEmitter();
    expect(() => out.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }))).toThrow();
    guardStdio([out]);
    expect(() => out.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }))).not.toThrow();
  });
});
