import { describe, it, expect } from 'vitest';

/**
 * SlipForm.tsx の**宣言順**を固定する。
 *
 * ⚠️ **`guardEdit` の宣言は `handleCellKeyDown` より上でなければならない。**
 * 下に置くと板挟みになる:
 *   - 依存配列に書く   → 描画時に評価されるので TDZ（tsc TS2448）で落ちる
 *   - 依存配列に書かない → 初回レンダーの `isLocked` を掴んで**凍る**
 *
 * 📌 **今は凍っても実害が出ない。ここを誤解しないこと（2026-08-14 実測）。**
 * `isLocked` の入力は `tab` だけ（`getVisualState(tab)` → `isLockedVisualState`）で、
 * `handleCellKeyDown` の依存には元から `tab` が入っている。だからロックが変わる瞬間には
 * callback も作り直され、新しい `guardEdit` を掴む。
 * 実験（伝票を開いたまま PRINTED へ変え、`disabled` を越えて F2 を撃つ）では
 * **修正の前後どちらでも商品選択は開かなかった** — 元のコードは脆弱ではなかった。
 *
 * ＝ このテストが守っているのは「バグの再発」ではなく、**安全が寄りかかっている前提**。
 * `isLocked` に権限や別ストアの値が1つ足された瞬間、凍った `guardEdit` は牙を剥く。
 * 宣言順と依存の明示を固定しておけば、その日が来ても壊れない。
 *
 * このプロジェクトには描画テストが無く、この種の欠陥は型でも lint の error でも
 * 止まらない（出るのは warning だけ）ので、原文で守る。
 */

// node:fs を使わず Vite の glob で読む — @types/node が無い構成でも typecheck が通る
// （`fullWidthConvention.test.ts` / `plateSearchMode.test.ts` と同じ作法）
const SOURCES = import.meta.glob('../**/*.{ts,tsx}', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

const src = (rel: string): string => {
  const hit = Object.entries(SOURCES).find(([path]) => path.endsWith(`/${rel}`));
  if (!hit) throw new Error(`原文が見つからない: ${rel}（移動・改名したらこのテストも直す）`);
  return hit[1];
};

const SLIP_FORM = src('components/SlipForm.tsx');

/** `const <name> = useCallback(` / `const <name> =` の出現位置 */
const declAt = (name: string): number => {
  const i = SLIP_FORM.search(new RegExp(`^\\s*const ${name}\\b`, 'm'));
  expect(i, `${name} の宣言が見つからない`).toBeGreaterThan(-1);
  return i;
};

/** `handleCellKeyDown` の依存配列（callback の直後の `}, [...]);`） */
const cellKeyDownDeps = (): string => {
  const start = declAt('handleCellKeyDown');
  const m = SLIP_FORM.slice(start).match(/\n\s*\}, \[([^\]]*)\]\);/);
  expect(m, 'handleCellKeyDown の依存配列が読めない').not.toBeNull();
  return m![1];
};

describe('SlipForm: 編集ガードの宣言順（stale closure の構造的な封じ込め）', () => {
  it('guardEdit は handleCellKeyDown より前に宣言されている', () => {
    expect(declAt('guardEdit')).toBeLessThan(declAt('handleCellKeyDown'));
  });

  it('isLocked も handleCellKeyDown より前 — guardEdit がこれを読むため', () => {
    expect(declAt('isLocked')).toBeLessThan(declAt('handleCellKeyDown'));
  });

  it('buildProductPatch も前 — 同じ callback から呼ばれる', () => {
    expect(declAt('buildProductPatch')).toBeLessThan(declAt('handleCellKeyDown'));
  });

  it('handleCellKeyDown の依存配列に guardEdit が入っている', () => {
    expect(cellKeyDownDeps()).toContain('guardEdit');
  });

  it('handleCellKeyDown の依存配列に tab が入っている（Enter の品名確定が凍る）', () => {
    expect(cellKeyDownDeps()).toMatch(/\btab\b/);
  });

  it('handleCellKeyDown の依存配列に buildProductPatch が入っている', () => {
    expect(cellKeyDownDeps()).toContain('buildProductPatch');
  });

  it('guardEdit は isLocked を依存に持つ（持たないと凍る）', () => {
    const g = SLIP_FORM.slice(declAt('guardEdit'));
    expect(g.slice(0, 200)).toMatch(/\}, \[isLocked\]\);/);
  });

  it('「宣言がこの下」を前提にした古い注釈が残っていない', () => {
    expect(SLIP_FORM).not.toContain('宣言がこの下');
  });
});
