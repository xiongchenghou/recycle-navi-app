import { describe, it, expect } from 'vitest';
import * as ts from 'typescript';
import { jaJP } from './locales/ja-JP';

/**
 * 日本語の画面に「証件」を出さない守衛（大王 2026-10-19「这里写的证件是不对的，証明書才对」）。
 *
 * <p>「証件」は中国語の「证件」を日本の字に直しただけで、日本語ではない。画面・紙面は「証明書」と書く。
 * 見るのは<b>画面に出る文字</b>だけ：日本語の訳文の値と、ソースの文字列・JSX の地の文。
 * コメントは開発者向けなので見ない（中国語由来の語が残っていても画面には出ない）。</p>
 */

const WRONG = '証件';

function values(node: unknown, path: string): Array<[string, string]> {
  if (typeof node === 'string') return [[path, node]];
  if (node && typeof node === 'object') {
    return Object.entries(node as Record<string, unknown>).flatMap(([k, v]) => values(v, path ? `${path}.${k}` : k));
  }
  return [];
}

/** 文字列・テンプレート・JSX の地の文だけを拾う（コメントは構文木に出てこない）。 */
function literalsWith(word: string, fileName: string, src: string): string[] {
  const kind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(fileName, src, ts.ScriptTarget.Latest, true, kind);
  const hits: string[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isStringLiteralLike(n) || ts.isTemplateLiteralToken(n) || ts.isJsxText(n)) {
      const text = n.getText(sf);
      if (text.includes(word)) {
        const { line } = sf.getLineAndCharacterOfPosition(n.getStart(sf));
        hits.push(`${fileName}:${line + 1}  ${text.trim().slice(0, 80)}`);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return hits;
}

const SOURCES = import.meta.glob(['../**/*.ts', '../**/*.tsx', '!../**/*.test.ts', '!../**/*.test.tsx', '!../i18n/locales/**'],
  { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

describe('日本語の画面は「証明書」（「証件」と書かない）', () => {
  it('日本語の訳文に「証件」が無い', () => {
    const all = values(jaJP, '');
    expect(all.length, '母数: 訳文の数（0 なら読めていない）').toBeGreaterThan(1000);
    expect(all.some(([, v]) => v.includes('証明書')), '陽性対照: 「証明書」を含む訳文がある').toBe(true);
    expect(all.filter(([, v]) => v.includes(WRONG)).map(([k, v]) => `${k}: ${v}`)).toEqual([]);
  });

  it('ソースの文字列・JSX の地の文に「証件」が無い（コメントは見ない）', () => {
    const files = Object.entries(SOURCES);
    expect(files.length, '母数: 走査したファイル数').toBeGreaterThan(300);
    expect(files.flatMap(([p, src]) => literalsWith(WRONG, p, src))).toEqual([]);
  });

  it('検出の対照: 文字列と JSX は拾い、コメントは拾わない', () => {
    const sample = [
      '// 証件 はコメント',
      '/* 証件 */',
      "const a = '証件A';",
      'const b = `証件${x}B`;',
      'const c = <p>証件C</p>;',
    ].join('\n');
    const hits = literalsWith(WRONG, 'sample.tsx', sample);
    expect(hits.map(h => h.split('  ')[0])).toEqual(['sample.tsx:3', 'sample.tsx:4', 'sample.tsx:5']);
  });
});
