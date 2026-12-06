import { describe, expect, it } from 'vitest';
import entryShell from './entry-shell.css?raw';

/**
 * 標籤の車牌詳細（大王 2026-10-24）: 地名を DOM の 2 番目に置き row-reverse で左へ見せ、
 * 幅が足りなければ wrap で地名を 2 段目（固定の高さ＋overflow で見えない所）へ落とす＝窄いと先に地名を省く。
 * どれか 1 つ外れると「分類・かなが消えて地名が残る」か、標籤の高さが内容で変わる（最高指示 111）。
 */
function rule(selector: string): string {
  const at = entryShell.indexOf(`${selector} {`);
  expect(at, `${selector} が entry-shell.css に無い`).toBeGreaterThanOrEqual(0);
  return entryShell.slice(at, entryShell.indexOf('}', at));
}

describe('entry-shell.css の車牌詳細', () => {
  const body = rule('.entry-shell .entry-tab__plate-detail');
  it.each([
    ['flex-direction', /flex-direction:\s*row-reverse\s*;/],
    ['flex-wrap', /flex-wrap:\s*wrap\s*;/],
    ['height（固定）', /(?:^|[\s;{])height:\s*\d+px\s*;/],
    ['overflow', /overflow:\s*hidden\s*;/],
  ])('%s', (_name, pattern) => {
    expect(body).toMatch(pattern);
  });
});
