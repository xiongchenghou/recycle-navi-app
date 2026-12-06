import { describe, it, expect } from 'vitest';
import DropdownSource from './CustomerSearchDropdown.tsx?raw';
import { codeOnly } from '../utils/testing/sourceGuards';

/**
 * 候補一覧が開いたら履歴パネルに道を譲る 1 ホップを字面で固定する（大王裁定 2026-09-16）。
 *
 * <p><b>なぜ要るか。</b> パネルは候補一覧より手前（z-45 ＞ z-40）に居るので、
 * 開いたままだと一覧の右側を覆う ——<b>実測で 1366 幅は 177px、1440 幅でも 103px</b>。
 * そこに居るのは「¥累計／N 回」と hover で出る鉛筆・削除、つまり
 * いま入力している人がこれから押す物。この機能の要件は
 * 「<b>当前操作に影響しないこと</b>」なので、覆ったままにできない。</p>
 *
 * <p><b>なぜ描画テストでは足りないか。</b> パネルは `NewSlip` が単独で持ち、
 * この部品とは store 越しにしか繋がっていない。呼び忘れても
 * この部品の描画テストは 1 件も赤くならない（`noteCustomerUpdated` が
 * 実際にその形で落ちていた）。</p>
 *
 * <p><b>畳むのであって閉じない。</b> 閉じると客と絞り込みまで捨ててしまい、
 * 見終わっていない人の作業が消える。畳めば右下の小札が残るので
 * 「どこへ行ったか」が画面に出ている。</p>
 */
describe('CustomerSearchDropdown → 履歴パネルへ道を譲る', () => {
  const code = codeOnly(DropdownSource);

  it('store の yieldToSearch を呼んでいる', () => {
    expect(code).toMatch(/yieldToSearch/);
  });

  it('呼ぶのは一覧が見えている間だけ（開いていないのに畳ませない）', () => {
    // visible を見る判断の中から呼ぶ。素の mount で無条件に呼ぶと、
    // 画面を開いただけで前の客のパネルが畳まれる。
    // store の取り出し（s.yieldToSearch）ではなく<b>呼び出し</b>を見るので、
    // 「visible が近くに在る呼び出しが 1 つ以上」を条件にする
    const calls = [...code.matchAll(/yield\w*\s*\(\s*\)/g)];
    expect(calls.length).toBeGreaterThan(0);
    const guarded = calls.some((m) => {
      const i = m.index ?? 0;
      return /visible/.test(code.slice(Math.max(0, i - 200), i));
    });
    expect(guarded).toBe(true);
  });

  it('自分で広げ直さない（広げるのは人の操作）', () => {
    expect(code).not.toMatch(/toggleCollapsed\s*\(\s*\)/);
  });
});
