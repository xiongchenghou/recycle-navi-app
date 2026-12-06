import { describe, it, expect } from 'vitest';
import { codeOnly, sourceMaterialProblems } from './testing/sourceGuards';

/**
 * 用語改名の守衛: 利用者向けの文言に「記帳」を戻させない。
 *
 * <p><b>背景</b>: 「記帳」は会計では「帳簿に書く」だけで金を渡す意味が無い。
 * 大王の業務は「印刷 → 確認ダイアログ → その瞬間に現金を渡す」であり、
 * これは実際に AI が業務ロジックを誤読する原因になった（2026-08-18）。
 * 呼び名は 2 段階で決まった —
 * ① 動作名・状態名とも「記帳」→「支払確定」（`53b0edd` ほか、後に破棄）、
 * ② 大王のさらなる裁定（`260d39a`）で動作名は「出納帳へ記入」（支払方法に
 * よらず正確）、状態名もそれに揃えて「記入済」（このブランチ）。
 * 経緯は変わっても、守るべきことは同じ — <b>「記帳」を元へ戻させない</b>。</p>
 *
 * <p><b>この土台に寄りかかる守衛は、必ず変異テストで赤くなることを確かめてから
 * 数える</b>（{@link ../testing/sourceGuards} の教え）。
 * `index.css?raw` が空文字を返してもテストが気づかなかった前例がある
 * （lockedStateFace.guard.test.ts）。同じ罠をここでも踏まないため、
 * 「材料が空でない」「検出器が実際に働く」の 2 つを本体の前に確かめる。</p>
 */

const SOURCES = import.meta.glob('../**/*.{ts,tsx}', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

/**
 * 「記帳」を残してよい場所。<b>足すときは理由を書くこと</b>。
 *
 * ⚠️ ここに足していいのは「機械が読む値・外部契約」だけ。
 * 「直すのが面倒だから」で足すと、この守衛は守衛でなくなる。
 */
const ALLOWED: ReadonlyArray<{ file: string; why: string }> = [
  {
    file: 'cashLedgerCsv.ts',
    why: 'CSV 見出し「記帳日時」は大王の Excel 関数が逐字依存。cashLedgerCsv.test.ts が別途固定',
  },
];

function sourceEntries(): Array<[string, string]> {
  return Object.entries(SOURCES).filter(([path]) => !path.includes('.test.'));
}

/** ファイルパスの末尾が ALLOWED のどれかに一致するか */
function isAllowed(path: string): boolean {
  return ALLOWED.some((a) => path.endsWith(a.file));
}

/**
 * 検出器の本体。コメントを落としたコードに「記帳」が残っていれば行番号つきで返す。
 *
 * <p>「出納帳」は文字が重ならない（出/納/帳 に「記」は含まれない）ので
 * 部分一致のままで安全 — 「出納帳」まで拾ってしまう心配は無い。</p>
 */
function offendersIn(file: string, src: string): string[] {
  const code = codeOnly(src);
  const lines = code.split('\n');
  const hits: string[] = [];
  lines.forEach((line, i) => {
    if (line.includes('記帳')) hits.push(`${file}:${i + 1}  ${line.trim()}`);
  });
  return hits;
}

describe('前提: 走査材料と検出器が壊れていない（空転防止）', () => {
  it('src 配下の ts/tsx が 100 本以上読めている', () => {
    expect(Object.keys(SOURCES).length).toBeGreaterThanOrEqual(100);
  });

  it('既知の大きいファイルが中身を持っている（SlipForm.tsx）', () => {
    const entry = Object.entries(SOURCES).find(([p]) => p.endsWith('/components/SlipForm.tsx'));
    expect(entry, 'SlipForm.tsx が glob で見つからない').toBeTruthy();
    const problems = sourceMaterialProblems('SlipForm.tsx', entry![1], { minLength: 10000 });
    expect(problems, problems.join('\n')).toEqual([]);
  });

  it('★阳性对照: 検出器は「記帳」を含む文字列を実際に捕まえる', () => {
    expect(offendersIn('x.ts', `const a = '記帳済';`)).toHaveLength(1);
    expect(offendersIn('x.ts', `label: '記帳'`)).toHaveLength(1);
  });

  it('★阳性对照: 検出器はコメント中の「記帳」を誤検出しない', () => {
    expect(offendersIn('x.ts', `// 記帳のことを説明する`)).toHaveLength(0);
    expect(offendersIn('x.ts', `/** 記帳した瞬間 */`)).toHaveLength(0);
  });

  it('検出器は「出納帳」を「記帳」の部分一致で誤検出しない', () => {
    expect(offendersIn('x.ts', `const a = '出納帳';`)).toHaveLength(0);
  });
});

describe('利用者向けの文言に「記帳」を戻させない', () => {
  it('許可リスト以外のソースに「記帳」が残っていない', () => {
    const violations: string[] = [];
    for (const [file, src] of sourceEntries()) {
      if (isAllowed(file)) continue;
      violations.push(...offendersIn(file, src));
    }
    expect(violations, `利用者向けの文言に「記帳」が残っている（記入へ）:\n${violations.join('\n')}`).toEqual(
      [],
    );
  });

  it('許可リストの各ファイルは実在し、今も「記帳」を含んでいる（腐った許可を放置しない）', () => {
    for (const { file } of ALLOWED) {
      const entry = Object.entries(SOURCES).find(([p]) => p.endsWith(file));
      expect(entry, `許可リストの ${file} が存在しない — エントリを消すこと`).toBeTruthy();
      expect(codeOnly(entry![1]), `許可リストの ${file} はもう「記帳」を含んでいない — エントリを消すこと`).toMatch(
        '記帳',
      );
    }
  });
});
