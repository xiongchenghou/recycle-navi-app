import { promises as fs } from 'node:fs';
import path from 'node:path';

/**
 * 一時ファイルの置き場。
 * job が成功しても失敗しても例外で抜けても消えるように、runner は finally で `removeAll()` を呼ぶ。
 * 起動時には `sweepStale()` で、前回の異常終了が残した物を掃除する。
 */
export interface TempFiles {
  readonly dir: string;
  /**
   * 名前をこの置き場の絶対パスに変え、**同時に後片付けの対象として記録する**。
   * ⚠️ 記録するのが要点: WIA は Node を介さずこのパスへ直接書くので、
   *    `write()` を通らない。検証で弾かれた画像がそのまま残るのを防ぐ。
   */
  path(name: string): string;
  write(name: string, data: Buffer): Promise<string>;
  read(name: string): Promise<Buffer>;
  /** この TempFiles が作った物だけを消す。他人のファイルは触らない。 */
  removeAll(): Promise<void>;
  /** dir 内の古いファイルを消す。戻り値は消した件数。 */
  sweepStale(maxAgeMs: number): Promise<number>;
}

export function createTempFiles(dir: string): TempFiles {
  const owned = new Set<string>();

  function resolve(name: string): string {
    if (name === '' || name.includes('/') || name.includes('\\') || name.includes('..')) {
      throw new Error(`一時ファイル名が不正です: ${name}`);
    }
    return path.join(dir, name);
  }

  function claim(name: string): string {
    const p = resolve(name);
    owned.add(p);
    return p;
  }

  return {
    dir,
    path: claim,

    async write(name, data) {
      const p = claim(name);
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(p, data);
      return p;
    },

    async read(name) {
      return fs.readFile(resolve(name));
    },

    async removeAll() {
      for (const p of owned) {
        await fs.rm(p, { force: true });
      }
      owned.clear();
    },

    async sweepStale(maxAgeMs) {
      let removed = 0;
      let names: string[];
      try {
        names = await fs.readdir(dir);
      } catch {
        return 0;
      }
      const cutoff = Date.now() - maxAgeMs;
      for (const name of names) {
        const p = path.join(dir, name);
        try {
          const st = await fs.stat(p);
          if (st.isFile() && st.mtimeMs < cutoff) {
            await fs.rm(p, { force: true });
            removed++;
          }
        } catch {
          /* 消せない物は放置。掃除は best-effort */
        }
      }
      return removed;
    },
  };
}
