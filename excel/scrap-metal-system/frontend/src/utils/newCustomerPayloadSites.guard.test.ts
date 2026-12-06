import { describe, it, expect } from 'vitest';
import { codeOnly, sourceMaterialProblems } from './testing/sourceGuards';

/**
 * 新規顧客を作る経路が `newCustomerPayload(tab)` を通っていることの守衛。
 *
 * <p><b>なぜ要るのか</b>: 顧客を作る場所は 3 か所（`SlipForm.tsx` の自動登録と
 * 顧客登録ボタン、`NewSlip.tsx` の「保存して閉じる」）あり、どれも手で同じ
 * オブジェクトを組んでいた。そのせいで <b>車牌詳細 3 項が `NewSlip.tsx` にだけ
 * 抜けている</b>という実害が出ている（2026-09-01 実測 F-09）。登録番号も同じ形で
 * 抜けうるので、字面で「全部の `customerApi.create(` の直後が
 * `newCustomerPayload(` である」ことを固定する。</p>
 *
 * <p>⚠️ `fs`/`path` は使えない（`@types/node` が無いので `tsc -b` が落ちる）。
 * `import.meta.glob` + `?raw` で読む（`slipFormHookOrder.test.ts` と同じ作法）。</p>
 */

// node:fs を使わず Vite の glob で読む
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

/** 顧客を作る経路を持つファイル。増えたらここへ足す */
const SITES: readonly string[] = ['components/SlipForm.tsx', 'pages/NewSlip.tsx'];

/** `customerApi.create(` の直後 40 文字以内に `newCustomerPayload(` が居ない箇所の行番号 */
function handRolledCreateLines(source: string): number[] {
  const code = codeOnly(source);
  const out: number[] = [];
  const marker = 'customerApi.create(';
  let at = code.indexOf(marker);
  while (at >= 0) {
    const after = code.slice(at + marker.length, at + marker.length + 40);
    if (!after.includes('newCustomerPayload(')) {
      out.push(code.slice(0, at).split('\n').length);
    }
    at = code.indexOf(marker, at + marker.length);
  }
  return out;
}

describe('前提: 材料とコメント除去が壊れていない', () => {
  for (const rel of SITES) {
    it(`${rel} が読めていて、除去でコードが消えていない`, () => {
      expect(sourceMaterialProblems(rel, src(rel))).toEqual([]);
    });
  }

  it('狙いの構造が実在する（断言が空振りしていない）', () => {
    for (const rel of SITES) {
      expect(codeOnly(src(rel)), rel).toContain('customerApi.create(');
    }
  });

  // 陽性対照 — 手で組んだ偽のスニペットを本当に捕まえられることを示す。
  // これが無いと、走査が 0 件しか返さない実装（例: marker の綴り間違い）でも
  // 上の本番断言は「合格」に化ける。
  it('陽性対照: 手で組んだ create は捕まる／通した create は捕まらない', () => {
    const bad = [
      'const custRes = await customerApi.create({',
      "  name: tab.customerName, plateNo: tab.plateNo, region: '', features: '',",
      '});',
    ].join('\n');
    expect(handRolledCreateLines(bad)).toEqual([1]);

    const good = 'const custRes = await customerApi.create(newCustomerPayload(tab));';
    expect(handRolledCreateLines(good)).toEqual([]);

    // コメントの中の偽物は数えない（コメント除去が効いていることの確認）
    const commented = '// const r = await customerApi.create({ name: x });';
    expect(handRolledCreateLines(commented)).toEqual([]);
  });
});

describe('顧客を作る経路は newCustomerPayload(tab) を通る', () => {
  for (const rel of SITES) {
    it(`${rel} のすべての customerApi.create( が newCustomerPayload( を渡している`, () => {
      expect(handRolledCreateLines(src(rel)), `手で組んだ create が残っている行: ${rel}`).toEqual([]);
    });

    it(`${rel} が newCustomerPayload を import している`, () => {
      expect(codeOnly(src(rel))).toContain('newCustomerPayload');
    });
  }
});
