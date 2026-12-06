import { describe, it, expect } from 'vitest';
import {
  codeOnly,
  cssOnly,
  sliceAround,
  findSwallowedRegions,
  sourceMaterialProblems,
} from './sourceGuards';

/**
 * 守衛の土台そのものの試験。
 *
 * <p>ここが空転すると、これに寄りかかる守衛 14 本が丸ごと空転する。
 * だから「素朴版なら落ちる」ことまで固定する（＝変異テストを試験の中へ畳み込む）。</p>
 */

/** 素朴版。これに戻したら下の試験が赤くなること、が本題。 */
function naiveCodeOnly(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

// 本番で実際に起きた形。`accept="image/*"` の `/*` が開始と誤認され、
// 次の `{/* … */}` の閉じまで真のコードが食われていた。
const JSX_WITH_IMAGE_ACCEPT = [
  '<div>',
  '  <input',
  '    ref={fileRef}',
  '    type="file"',
  '    accept="image/*"',
  '    className="hidden"',
  '    onChange={handlePhotoUpload}',
  '  />',
  '</div>',
  '',
  '{/* フッター */}',
  '<Footer onSave={handleSave} />',
].join('\n');

describe('codeOnly — 本物のコメントだけ落とす', () => {
  it('ブロックコメントは落ちる', () => {
    expect(codeOnly('const a = 1;\n/* 説明 */\nconst b = 2;')).not.toContain('説明');
  });

  it('JSX の中のコメントも落ちる', () => {
    expect(codeOnly('<div>{/* 説明 */}</div>')).not.toContain('説明');
  });

  it('行コメントは落ちる', () => {
    expect(codeOnly('const a = 1; // 説明')).not.toContain('説明');
  });

  it('URL の // は落とさない', () => {
    expect(codeOnly("const u = 'https://example.com/a';")).toContain('https://example.com/a');
  });

  it('accept="image/*" の直後のコードを食わない', () => {
    const code = codeOnly(JSX_WITH_IMAGE_ACCEPT);
    expect(code).toContain('onChange={handlePhotoUpload}');
    expect(code).toContain('<Footer onSave={handleSave} />');
    expect(code).not.toContain('フッター'); // 本物のコメントはちゃんと消える
  });

  // ここが本題。素朴版に戻したら必ず赤くなる、を試験の中に畳み込む。
  it('素朴版は同じ材料で真のコードを食う（＝この修正が効いている証拠）', () => {
    const naive = naiveCodeOnly(JSX_WITH_IMAGE_ACCEPT);
    expect(naive).not.toContain('onChange={handlePhotoUpload}');
    expect(naive.length).toBeLessThan(codeOnly(JSX_WITH_IMAGE_ACCEPT).length);
  });
});

describe('cssOnly — CSS には行コメントが無い', () => {
  it('ブロックコメントは落ちる', () => {
    expect(cssOnly('/* 説明 */\n.a { color: red; }')).not.toContain('説明');
  });

  it('url(//…) を壊さない', () => {
    expect(cssOnly('.a { background: url(//cdn.example.com/x.png); }')).toContain(
      '//cdn.example.com/x.png',
    );
  });
});

describe('sliceAround', () => {
  // after は marker の開始位置から数える（marker 自身を含む）
  it('marker の前後を切り出す', () => {
    expect(sliceAround('aaaaXbbbb', 'X', 2, 3)).toBe('aaXbb');
  });

  it('marker が無ければ黙って通さず落ちる', () => {
    expect(() => sliceAround('abc', 'ZZZ')).toThrow(/ZZZ/);
  });
});

describe('findSwallowedRegions — 誤認される /* を見つける', () => {
  it('accept="image/*" を誤認位置として報告する', () => {
    const regions = findSwallowedRegions(JSX_WITH_IMAGE_ACCEPT);
    expect(regions.length).toBe(1);
    expect(regions[0].probe).toContain('className="hidden"');
  });

  it('本物のコメントは報告しない', () => {
    expect(findSwallowedRegions('const a = 1;\n/* 説明 */\n{/* 説明 */}')).toEqual([]);
  });
});

describe('sourceMaterialProblems — 断言を書く前の前提', () => {
  it('CSS には cssOnly を指定できる（url(//…) を消さない）', () => {
    const css = '.a { background: url(//cdn.example.com/x.png); }\n'.repeat(40);
    expect(sourceMaterialProblems('index.css', css, { strip: cssOnly })).toEqual([]);
  });

  const long = (body: string) => body + '\n' + 'const filler = 1;\n'.repeat(80);

  it('健全な材料は問題なしを返す', () => {
    expect(sourceMaterialProblems('fixture.tsx', long(JSX_WITH_IMAGE_ACCEPT))).toEqual([]);
  });

  it('空の材料を名指しする（?raw が読めていない形）', () => {
    const problems = sourceMaterialProblems('empty.css', '');
    expect(problems.length).toBe(1);
    expect(problems[0]).toContain('読めていない');
  });

  it('短すぎる材料も名指しする', () => {
    expect(sourceMaterialProblems('tiny.tsx', 'const a = 1;')).not.toEqual([]);
  });

  // 誤食を仕込んだ材料ではなく、除去そのものが壊れた場合を再現する。
  // sourceMaterialProblems は codeOnly を内部で使うので、ここでは
  // 「誤食区間の標本が残っているか」の判定ロジックを直に確かめる。
  it('誤食が起きていれば、行番号つきで名指しする', () => {
    const src = long(JSX_WITH_IMAGE_ACCEPT);
    const regions = findSwallowedRegions(src);
    expect(regions.length).toBe(1);
    // 素朴版で除去すると標本は消える ＝ 空転の条件が揃う
    expect(naiveCodeOnly(src)).not.toContain(regions[0].probe);
    // 修正版なら残る ＝ 前提が通る
    expect(codeOnly(src)).toContain(regions[0].probe);
  });
});
