import { describe, it, expect } from 'vitest';
import customerManagementSrc from '../pages/CustomerManagement.tsx?raw';
import transactionHistorySrc from '../pages/TransactionHistory.tsx?raw';
import productListSrc from '../components/product/ProductBoardPanel.tsx?raw';
import { codeOnly, sourceMaterialProblems } from './testing/sourceGuards';

/**
 * 「絞り込みを押しても一覧が変わらない」の再発防止。
 *
 * 2026-08-16 実測: 顧客管理で地域を選んでも一覧は 8,932 件のまま（100% 再現）。
 * 各絞り込みの `onSelect` が `setTimeout(loadCustomers, 50)` を併発しており、
 * その setTimeout が掴んでいたのは**押した瞬間＝まだ絞り込む前**の `loadCustomers`。
 * 正しい要求のあとに「条件なしの要求」が届いて上書きしていた。
 *
 * `loadCustomers` は絞り込みを依存に持つので `useEffect([loadCustomers])` が既に再取得する。
 * 手で蹴る行は**余計なうえに有害**だった。ところが
 * 「選んだら再読み込みする」は極めて自然に見えるので、また書かれる。だから機械で止める。
 */

const FILTER_SETTERS = ['setRegion', 'setPlateClassFilter', 'setPlateKanaFilter'] as const;

/** 呼び出しの直後 N 文字に別の識別子が現れるか */
function callFollowedBy(src: string, callee: string, needle: string, window = 300): boolean {
  const re = new RegExp(`\\b${callee}\\s*\\(`, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    if (src.slice(m.index, m.index + window).includes(needle)) return true;
  }
  return false;
}

const SOURCES: ReadonlyArray<[string, string]> = [
  ['CustomerManagement.tsx', customerManagementSrc],
  ['TransactionHistory.tsx', transactionHistorySrc],
  ['ProductBoardPanel.tsx', productListSrc],
];

describe('前提: 材料とコメント除去が壊れていない', () => {
  // ⚠️ 2026-08-16 実測: ここが素朴なコメント除去だった間、
  //    CustomerManagement.tsx 行2133 付近と TransactionHistory.tsx 行2488 付近は
  //    `accept="image/*"` に食われて**下の否定断言から見えていなかった**
  //    （その区間に setTimeout(loadCustomers, 50) を植えても緑のまま＝変異テストで実証）。
  it.each(SOURCES)('%s が読めていて、除去でコードが消えていない', (name, src) => {
    expect(sourceMaterialProblems(name, src)).toEqual([]);
  });

  it('コメントだけ落ちて、コードは残る', () => {
    const stripped = codeOnly(customerManagementSrc);
    expect(stripped).toContain('useEffect');            // コードは残る
    expect(stripped).toContain('loadCustomers');        // 同上
    expect(stripped).not.toContain('絞り込みの再取得はここ 1 本だけ');  // コメントは消える
  });
});

describe('絞り込みの再取得は useEffect 1 本に任せる', () => {
  it.each(FILTER_SETTERS)('%s の直後で loadCustomers を手で蹴っていない', (setter) => {
    expect(callFollowedBy(codeOnly(customerManagementSrc), setter, 'loadCustomers')).toBe(false);
  });

  // 素の関数参照を渡す形は、掴んだ瞬間の値で固まるので特に危ない
  it('setTimeout に loadCustomers の素の参照を渡していない', () => {
    expect(codeOnly(customerManagementSrc)).not.toMatch(/setTimeout\(\s*loadCustomers\s*[,)]/);
  });

  // 再取得の本体。これを消すと絞り込みが一切効かなくなる
  it('useEffect([loadCustomers]) が残っている', () => {
    expect(customerManagementSrc).toMatch(/useEffect\(\(\)\s*=>\s*\{\s*loadCustomers\(\);\s*\}\s*,\s*\[loadCustomers\]\)/);
  });
});

describe('検索語の即時実行は消さない（あれは別物）', () => {
  // 車号・顧客名は依存に入れていない（防抖のため）ので useEffect は発火しない。
  // 検索語はgetState、ほかの条件は最新loadCustomersRefを通じて読む。
  // 「同じ形だから」と一緒に消すと、履歴から選んでも検索されなくなる
  // v10（裁定 170）で車号・顧客名の 2 欄は検索欄 1 つになったので、それぞれ 1 か所
  it('検索履歴から選んだときの即時実行が残っている', () => {
    const hits = customerManagementSrc.match(/setTimeout\(\(\) => loadCustomersRef\.current\(\), 0\)/g) || [];
    expect(hits.length).toBe(1);
  });

  it('入力の防抖（400ms）も残っている', () => {
    const hits = customerManagementSrc.match(/setTimeout\(\(\) => \{[^}]*loadCustomersRef\.current\(\);\s*\}, 400\)/g) || [];
    expect(hits.length).toBe(1);
  });
});

describe('他画面が使っている正しい回避策を残す', () => {
  // 取引履歴は ref 越しに最新を呼ぶ。素の参照を掴まないので凍らない
  it('取引履歴は loadSlipsRef.current() で呼ぶ', () => {
    expect(transactionHistorySrc).toContain('loadSlipsRef.current()');
    expect(codeOnly(transactionHistorySrc)).not.toMatch(/setTimeout\(\s*loadSlips\s*[,)]/);
  });

  // 商品一覧は zustand のアクション。中で get() から読むので凍らない
  it('商品一覧は store のアクションを呼ぶ（画面の状態を閉じ込めない）', () => {
    expect(productListSrc).toContain('fetchProducts');
    expect(codeOnly(productListSrc)).not.toMatch(/setTimeout\(\s*fetchProducts\s*[,)]/);
  });
});
