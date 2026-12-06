import { describe, it, expect } from 'vitest';
import { codeOnly, sourceMaterialProblems } from '../utils/testing/sourceGuards';

/**
 * 顧客詳細を開く画面は、<b>渡したトークンで自分でも `useLayer` を呼ぶ</b>ことを固定する。
 *
 * <p><b>なぜ型では足りないか。</b> `layerToken` は必須 prop なので「渡し忘れ」は
 * TypeScript が止める。止められないのは<b>渡したのに帳簿へ積んでいない</b>形で、
 * このとき顧客詳細は帳簿に居ないので `isTopLayer` が永久に false ——
 * Escape で閉じなくなる（×と背景クリックは効くので気付きにくい）。</p>
 *
 * <p><b>なぜ描画テストでは足りないか。</b> この壊れ方は<b>新しい宿主が増えた日</b>に
 * 生まれる。既存 3 宿主をいくら描いても、4 つ目は誰も描かない。
 * だから「render している全ファイル」を字面で数える。</p>
 *
 * <p>この形の壊れ方はこれで 3 度目（① 宿主が層ごとの早退条件を並べる方式 →
 * ② 子が picker を足して即再発 → ③ 子の白名単が宿主の層を素通り）。
 * 3 度目の修正で「自分が最前面か」だけを見る形にしたので、
 * <b>宿主が積んでいること</b>が唯一の前提になった。その前提をここで守る。</p>
 */

const SOURCES = import.meta.glob('../**/*.tsx', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

/** 顧客詳細を描いている本番ファイル（テストと部品自身は除く） */
const HOSTS = Object.entries(SOURCES)
  .filter(([path]) => !path.includes('.test.'))
  .filter(([path]) => !path.endsWith('/CustomerDetailModal.tsx'))
  .filter(([, src]) => codeOnly(src).includes('<CustomerDetailModal'))
  .map(([path, src]) => ({ path, code: codeOnly(src), src }));

/** `layerToken="x"` / `layerToken={'x'}` の中身。文字列リテラルだけを拾う */
function tokensOf(code: string): string[] {
  const out: string[] = [];
  const re = /layerToken=(?:"([^"]+)"|\{'([^']+)'\}|\{"([^"]+)"\})/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code)) !== null) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

describe('顧客詳細を開く画面は、そのトークンを帳簿へ積む', () => {
  it('前提: 既存宿主と仕入記録の宿主が見つかる（材料が空だと以下の断言は全部空転する）', () => {
    expect(HOSTS.map((h) => h.path).sort()).toEqual([
      '../pages/CustomerManagement.tsx',
      '../pages/PurchaseMatrixPage.tsx',
      '../pages/ReceivablesPage.tsx',
      '../pages/TransactionHistory.tsx',
      // 開単の候補から右に出す（大王 2026-10-12）
      './CustomerSearchDropdown.tsx',
    ]);
  });

  it.each(HOSTS.map((h) => h.path))('%s: 材料とコメント除去が壊れていない', (path) => {
    const host = HOSTS.find((h) => h.path === path)!;
    expect(sourceMaterialProblems(path, host.src)).toEqual([]);
  });

  it.each(HOSTS.map((h) => h.path))('%s: layerToken を字面で渡している', (path) => {
    const host = HOSTS.find((h) => h.path === path)!;
    const tokens = tokensOf(host.code);
    expect(
      tokens.length,
      `${path}: layerToken が文字列リテラルで見つからない。` +
        `変数や定数で渡すと「帳簿へ積んだか」を機械で対にできない —— リテラルで書くこと`,
    ).toBeGreaterThan(0);
  });

  it.each(HOSTS.map((h) => h.path))('%s: 同じトークンで useLayer を呼んでいる', (path) => {
    const host = HOSTS.find((h) => h.path === path)!;
    for (const token of tokensOf(host.code)) {
      expect(
        host.code,
        `${path}: layerToken="${token}" を渡しているのに useLayer('${token}', …) が無い。` +
          `帳簿に居ない層は「最前面」に決してならないので、顧客詳細が Escape で閉じなくなる`,
      ).toContain(`useLayer('${token}'`);
    }
  });

  it('顧客詳細は白名単ではなく「自分が最前面か」で判定している', async () => {
    const src = (await import('./CustomerDetailModal.tsx?raw')).default;
    const code = codeOnly(src);
    expect(sourceMaterialProblems('CustomerDetailModal.tsx', src)).toEqual([]);
    expect(code).toContain('isTopLayer(layerToken)');
    // 旧・白名単（宿主が自分の上に開いた層を素通りする形）へ戻っていない
    expect(code).not.toContain("startsWith('customer-detail:')");
  });

  /**
   * 🔴 2026-09-18 に `if (innerLayer) return;`（死んでいた「二重の守り」）を外した。
   * 外せた理由は「内側の層が積まれていれば `isTopLayer(layerToken)` は必ず false」だが、
   * それは<b>宿主の札と内側の札が別物</b>であることに依存している ——
   * 同じ文字列だと `pushLayer` が `stack.includes(token)` で空振りし、
   * 内側が開いている最中に最前面＝宿主自身になって Escape で閉じてしまう。
   *
   * <p>この前提は型でも描画テストでも守れない（新しい宿主が増えた日に生まれる形）。
   * だから字面で数える。</p>
   */
  it('🔴 宿主の札は内側の札と衝突しない（衝突すると死んだ守りを外した前提が崩れる）', () => {
    const INNER = 'customer-detail:inner';
    const hostTokens = HOSTS.flatMap((h) => tokensOf(h.code));
    expect(hostTokens.length, '宿主の札が 1 つも拾えていない（断言が空転する）').toBeGreaterThan(0);
    // 部品側が実際にその札で積んでいることも同時に確かめる（片方だけ直す事故を防ぐ）
    const modalSrc = Object.entries(SOURCES)
      .find(([path]) => path.endsWith('/CustomerDetailModal.tsx'))?.[1] ?? '';
    expect(modalSrc, '部品そのものが glob で拾えていない（断言が空転する）').not.toBe('');
    const modal = codeOnly(modalSrc);
    expect(modal, '内側の札の綴りが変わったらこの検査ごと見直すこと')
      .toContain(`useLayer('${INNER}'`);
    for (const t of hostTokens) {
      expect(t, `宿主の札 "${t}" が内側の札と同じ`).not.toBe(INNER);
    }
  });
});
