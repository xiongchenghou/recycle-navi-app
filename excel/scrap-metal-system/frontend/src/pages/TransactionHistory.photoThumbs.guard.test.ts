import { describe, it, expect } from 'vitest';
import transactionHistorySrc from './TransactionHistory.tsx?raw';
import { codeOnly, sliceAround, sourceMaterialProblems } from '../utils/testing/sourceGuards';

/**
 * 取引履歴の写真列（V73）が、この 3 つの形から外れないようにする。
 * どれも「型検査もふつうのテストも通ってしまう」種類の壊れ方。
 *
 * ① サムネ取得の依存が `slips` 配列そのものだと**毎レンダで新参照**になり、
 *    取得が無限に走る（本番の RDS に毎秒リクエストが飛ぶ）
 * ② 写真セルで伝播を止め忘れると、サムネを押しただけで詳細モーダルが開く
 *    （`<tr>` に `onClick={viewSlipDetail}` が居る）
 * ③ モバイルの写真ボタンに `md:min-h-0` を書くと、PC 側へ `min-height:0` が
 *    出力されて呼び出し側の寸法を後勝ちで潰す（CLAUDE.md に実測事故 2 件）
 */
describe('前提: 材料とコメント除去が壊れていない', () => {
  // 空の ?raw も、除去のしすぎも、下の否定断言を「合格」に化けさせる
  it('TransactionHistory.tsx が読めていて、除去でコードが消えていない', () => {
    expect(sourceMaterialProblems('TransactionHistory.tsx', transactionHistorySrc)).toEqual([]);
  });

  it('材料に狙いの構造が実在する（断言が空振りしていない）', () => {
    const code = codeOnly(transactionHistorySrc);
    expect(code).toContain('loadPhotoThumbs');
    expect(code).toContain("case 'photos'");
    expect(code).toContain('setPhotoDialogSlip');
  });
});

describe('サムネ取得が無限ループしない', () => {
  it('依存は id を連結した文字列で、slips 配列そのものではない', () => {
    const code = codeOnly(transactionHistorySrc);
    expect(code).toContain('const slipIdKey = slips.map((s) => s.id).join(\',\')');

    // ⚠️ 断言はサムネ取得の塊だけに絞る —— このファイルには**以前からの**
    //    `}, [slips]);` が別の useEffect に在り、全体へ張ると無関係な箇所まで
    //    直せと言う守衛になる（射程を絞るのは photoDeleteReachable と同じ理由）
    const block = sliceAround(transactionHistorySrc, 'const loadPhotoThumbs = useCallback', 14);
    expect(block).toContain('}, [slipIdKey]);');
    // 配列そのものを依存にすると毎レンダで新参照 = 取得が止まらない
    expect(block).not.toContain('}, [slips]);');
  });

  it('一覧の主クエリとは別便で、失敗しても握り潰す（写真で一覧を巻き添えにしない）', () => {
    const fetchBlock = sliceAround(transactionHistorySrc, 'slipApi.photoThumbs(ids)', 6);
    expect(fetchBlock).toContain('catch');
  });
});

describe('サムネを押しても詳細モーダルが開かない', () => {
  it("case 'photos' のセルは伝播を止めている（<tr> の onClick が居る）", () => {
    const cell = sliceAround(transactionHistorySrc, "case 'photos'", 8);
    expect(cell).toContain('stopPropagation');
  });
});

describe('モバイルの写真ボタンが指で押せる', () => {
  it('max-md: を使い、md:min-h-0 は書かない', () => {
    const button = sliceAround(transactionHistorySrc, 'setPhotoDialogSlip(slip);', 10);
    expect(button).toContain('max-md:min-h-touch');
    // md:min-h-0 は「元に戻す」ではなく PC 側へ min-height:0 を出力する。
    // 呼び出し側が渡した寸法を後勝ちで打ち消す（ログイン送信が 50→44px になった形）。
    // 射程はこのボタンだけで良い。ここが見るのは「このボタンが下限を持っているか」で、
    // 「前端のどこにも禁じ手が無いか」は touchTargetIdiom.guard.test.ts が全体を走査する。
    // （かつてこの絞りは「このファイルの他所に旧い md:min-h-0 が残っているから」が理由
    //   だったが、2026-09-03 に前端 108 箇所を片付けたのでその前提はもう無い）
    expect(button).not.toContain('md:min-h-0');
  });
});

describe('画像列は並べ替えの対象にしない', () => {
  it('SLIP_SORTABLE_KEYS に photos を足していない（押しても動かない矢印になる）', async () => {
    const sortSrc = (await import('../utils/slipSortColumns?raw')).default as string;
    expect(codeOnly(sortSrc)).not.toContain("'photos'");
  });
});
