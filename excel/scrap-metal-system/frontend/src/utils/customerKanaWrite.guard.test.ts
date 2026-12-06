import { describe, it, expect } from 'vitest';
import customerManagementSrc from '../pages/CustomerManagement.tsx?raw';
import { codeOnly, sourceMaterialProblems } from './testing/sourceGuards';

/**
 * 顧客の「ふりがなを壊す書き込み」を止める守衛。
 *
 * <p>2026-08-16、ふりがなが消える経路が2本見つかった。どちらも送る payload の
 * 形の問題なので、<b>純関数のテストでは踏めない</b>。実挙動は後端テストが見るが、
 * 前端側が元の書き方へ戻るのはここで止める。</p>
 *
 * <p>⚠️ <b>`fs`/`path` は使えない。</b>この前端に `@types/node` は入っていないので、
 * vitest は vite 経由で通っても <b>`tsc -b`（＝ `npm run build`）が落ちる</b>。
 * 手元で緑に見えるのは、ホームディレクトリに残った無関係な
 * `/Users/…/node_modules/@types/node` を TypeScript が拾ってしまうためで、
 * <b>clean clone の Vercel ビルドでは必ず落ちる</b>。`?raw` を使うこと。</p>
 */

// コメントを落としてから見る。これを忘れると、この不具合を説明した
// コメント自身が守衛に引っかかる（`customerFilterRefetch` で実際に踏まれた）。
const code = codeOnly(customerManagementSrc);

describe('前提: 材料とコメント除去が壊れていない', () => {
  // 空の ?raw も、コメント除去がコードを食う誤食も、どちらも否定断言を
  // 「合格」に化けさせる。土台の判定は testing/sourceGuards に集約してある。
  it('CustomerManagement.tsx が読めていて、除去でコードが消えていない', () => {
    expect(sourceMaterialProblems('CustomerManagement.tsx', customerManagementSrc)).toEqual([]);
  });

  it('狙いの構造が実在する（断言が空振りしていない）', () => {
    expect(code).toContain('customerApi.update');
  });
});

describe('L8: 保存でふりがなを消さない', () => {
  it('未入力のふりがなは空文字ではなく undefined で送る', () => {
    // 空文字で送ると後端の「指定なし」判定をすり抜け、name_kana に "" が焼き付く。
    // 備考だけ直して保存した場合でも既存のふりがなが消えていた。
    expect(code).toContain('nameKana: formData.nameKana?.trim() || undefined');
  });

  it('payload が nameKana を明示的に組み立てている', () => {
    // `...baseData` に生の nameKana が残ったままだと上の1行が無効化される
    const at = code.indexOf('const payload = {');
    expect(at).toBeGreaterThan(0);
    expect(code.slice(at, at + 500)).toContain('nameKana:');
  });
});

describe('L9: 車牌だけ直したときに読みを作り直させない', () => {
  it('車牌インライン更新は name を送らない', () => {
    // 後端は「name が来た＝改名」とみなしてふりがなを作り直すので、
    // 人が手で直した読みが機械読みへ黙って戻る。
    const at = code.indexOf('customerApi.update(inlinePlateId');
    expect(at).toBeGreaterThan(0);
    const block = code.slice(at, at + 600);
    // ⚠️ 否定断言だけだと切り出しに失敗しても通ってしまうので、
    //    ブロックを正しく掴めていることを同時に確かめる
    expect(block).toContain('plateKana: draft.kana');
    expect(block).not.toContain('name: target.name');
  });
});
