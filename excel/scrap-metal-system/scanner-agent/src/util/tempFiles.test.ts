import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTempFiles } from './tempFiles';

let dir: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'scanner-agent-test-'));
});

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

describe('tempFiles', () => {
  it('writes and reads back through a scoped path', async () => {
    const t = createTempFiles(dir);
    const p = await t.write('scan-1.jpg', Buffer.from([1, 2, 3]));
    expect(p).toBe(path.join(dir, 'scan-1.jpg'));
    expect(await fs.readFile(p)).toEqual(Buffer.from([1, 2, 3]));
  });

  it('creates the directory on demand', async () => {
    const nested = path.join(dir, 'a', 'b');
    const t = createTempFiles(nested);
    await t.write('x.bin', Buffer.from('x'));
    expect((await fs.stat(nested)).isDirectory()).toBe(true);
  });

  it('removeAll deletes everything it handed out and nothing else', async () => {
    const t = createTempFiles(dir);
    await t.write('scan-1.jpg', Buffer.from('a'));
    await t.write('scan-1.pdf', Buffer.from('b'));
    await fs.writeFile(path.join(dir, 'someone-elses.txt'), 'keep');
    await t.removeAll();
    expect(await fs.readdir(dir)).toEqual(['someone-elses.txt']);
  });

  // WIA は Node を通さず outPath へ直接書く。path() を貰った時点で後片付けの対象に
  // 入っていないと、検証（JPEG でない・領域が守られていない）で弾かれた画像が残る。
  it('removeAll also deletes a file that only path() handed out', async () => {
    const t = createTempFiles(dir);
    const p = t.path('scan-written-by-powershell.jpg');
    await fs.writeFile(p, 'as if wia wrote it');
    await t.removeAll();
    expect(await fs.readdir(dir)).toEqual([]);
  });

  it('removeAll is safe to call twice and when a file is already gone', async () => {
    const t = createTempFiles(dir);
    const p = await t.write('scan-1.jpg', Buffer.from('a'));
    await fs.unlink(p);
    await expect(t.removeAll()).resolves.toBeUndefined();
    await expect(t.removeAll()).resolves.toBeUndefined();
  });

  it('sweepStale removes files older than the window and keeps fresh ones', async () => {
    const t = createTempFiles(dir);
    const old = path.join(dir, 'scan-old.jpg');
    const fresh = path.join(dir, 'scan-new.jpg');
    await fs.writeFile(old, 'o');
    await fs.writeFile(fresh, 'n');
    const longAgo = new Date(Date.now() - 48 * 3600 * 1000);
    await fs.utimes(old, longAgo, longAgo);

    const removed = await t.sweepStale(24 * 3600 * 1000);
    expect(removed).toBe(1);
    expect(await fs.readdir(dir)).toEqual(['scan-new.jpg']);
  });

  it('sweepStale on a directory that does not exist yet is a no-op', async () => {
    const t = createTempFiles(path.join(dir, 'never-created'));
    await expect(t.sweepStale(1000)).resolves.toBe(0);
  });

  it('path() refuses a name that would escape the scope', () => {
    const t = createTempFiles(dir);
    expect(() => t.path('../evil.jpg')).toThrowError(/一時ファイル/);
    expect(() => t.path('sub/evil.jpg')).toThrowError(/一時ファイル/);
  });
});
