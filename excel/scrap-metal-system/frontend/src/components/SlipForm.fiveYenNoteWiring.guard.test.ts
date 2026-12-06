import { describe, it, expect } from 'vitest';
import SlipFormSource from './SlipForm.tsx?raw';
import { codeOnly } from '../utils/testing/sourceGuards';

/**
 * 5円未満切捨の説明が注記行まで<b>実際に届いている</b>ことを字面で固定する。
 *
 * <p><b>なぜ要るか。</b> 判断は `utils/slipNoteRow.ts` の純関数が持ち、単体テストで
 * 緑になっている。だが純関数は<b>呼ばれなければ一度も起きない</b> —— 例外も
 * テスト失敗も出ず、機能だけが存在しない。このリポジトリが繰り返し踏んでいる形
 * （層は作ったのに隣へ渡す 1 ホップが落ちる）なので、渡していることを別に守る。</p>
 *
 * <p><b>なぜ型では足りないか。</b> `itemAmountSum` は任意項目にしてある
 * （渡さない呼び出し元の挙動を変えないため）。渡し忘れても型検査は通る。</p>
 */
const CODE = codeOnly(SlipFormSource);

describe('5円未満切捨の注記（SlipForm の接線）', () => {
  it('材料が空でない（検出器が空振りしていないことを先に確かめる）', () => {
    expect(SlipFormSource.length).toBeGreaterThan(10000);
    // コメントを外しても残る＝本文に実在する語であることの陽性対照
    expect(CODE).toContain('resolveSlipNote');
    expect(CODE).toContain('visualState');
  });

  it('注記行へ明細金額の和を渡している', () => {
    expect(CODE).toContain('itemAmountSum');
  });

  it('和はストアと同じ 1 つの実装から取る（画面で別の数え方を生やさない）', () => {
    expect(CODE).toContain('sumItemAmounts');
  });
});
