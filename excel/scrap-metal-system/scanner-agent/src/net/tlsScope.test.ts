import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * R12 の守衛。LAN の機器は自己署名証明書なので検証を切る必要があるが、
 * その緩和が `api.recycle-navi.co.jp`（免許証の画像が通る経路）に波及すると
 * 静かに中間者攻撃を許すことになる。
 *
 * この試験は SQL 口径ガードと同じ流儀で **ソースの文字列**を見る。
 * 実行時の挙動は見ないので万能ではないが、「うっかり別の場所へ書いた」は必ず捕まる。
 *
 * ⚠️ **注釈は落としてから見る。** 落とさないと、この規則を説明している注釈自身が
 * 違反として引っかかる（実際に最初そうなった）。落とし方が効いていることは
 * 下の「陽性対照」で毎回確かめている — 落としすぎて全部が空になれば、
 * どんな違反も見つからない緑になってしまうため。
 */

const SRC = path.resolve(__dirname, '..');

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      out.push(...sourceFiles(full));
    } else if (name.endsWith('.ts') && !name.endsWith('.test.ts')) {
      out.push(full);
    }
  }
  return out;
}

/** ブロック注釈と行注釈を落とす。`http://` の `//` は残す（前が `:` のものは行注釈ではない）。 */
export function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

const files = sourceFiles(SRC);
const code = new Map(files.map((f) => [f, stripComments(readFileSync(f, 'utf8'))]));

describe('the scan itself is sound', () => {
  it('found the source tree it means to scan', () => {
    expect(files.length).toBeGreaterThan(20);
    expect(files.some((f) => f.endsWith(path.join('net', 'lanHttp.ts')))).toBe(true);
  });

  it('positive control: stripping comments keeps real code', () => {
    const lan = code.get(path.join(SRC, 'net', 'lanHttp.ts')) ?? '';
    expect(lan).toContain('rejectUnauthorized');
    expect(lan).toContain('export const lanHttp');
    // 逆に、注釈の中にしかない語は消えている
    expect(lan).not.toContain('NODE_TLS_REJECT_UNAUTHORIZED');
  });

  it('positive control: a URL literal survives the line-comment strip', () => {
    expect(stripComments("const u = 'http://192.168.1.50'; // note")).toContain("'http://192.168.1.50'");
  });
});

describe('TLS relaxation is scoped to net/lanHttp.ts', () => {
  it('appears in exactly one file', () => {
    const offenders = [...code.entries()]
      .filter(([, text]) => text.includes('rejectUnauthorized'))
      .map(([f]) => path.relative(SRC, f));
    expect(offenders).toEqual([path.join('net', 'lanHttp.ts')]);
  });

  it('verification is never disabled globally', () => {
    for (const [, text] of code) {
      expect(text).not.toContain('NODE_TLS_REJECT_UNAUTHORIZED');
    }
  });

  it('the cloud api client uses plain fetch, not the LAN transport', () => {
    const client = code.get(path.join(SRC, 'api', 'client.ts')) ?? '';
    expect(client).not.toContain('lanHttp');
    expect(client).toContain('fetch');
  });

  it('only the LAN protocol layers and explicit LAN entry points import lanHttp', () => {
    const importers = [...code.entries()]
      .filter(([f]) => !f.endsWith('lanHttp.ts'))
      .filter(([, text]) => /from '.*net\/lanHttp'/.test(text))
      .map(([f]) => path.relative(SRC, f))
      .sort();
    expect(importers).toEqual(
      // The synthetic slip-test CLI has no backend client or key; API TLS remains validated.
      ['main.ts', path.join('print', 'ipp.ts'), path.join('print', 'slipIpp.ts'), 'probe.ts', path.join('scan', 'escl.ts'), 'slipPrintTest.ts'].sort()
    );
  });
});
