import { describe, it, expect } from 'vitest';
import SlipFormSource from './SlipForm.tsx?raw';
import { codeOnly } from '../utils/testing/sourceGuards';

/**
 * 顧客履歴パネルへ「主档が直った」を渡す<b>1 ホップ</b>を字面で固定する。
 *
 * <p><b>なぜ要るか。</b> 2026-09-16 の実ブラウザ検証で、
 * 車号を 8888 → 8887 に直した直後、伝票のタブは 8887 になったのに
 * <b>履歴パネルの見出しだけ 88-88 のまま</b>だった。原因は
 * `useCustomerHistoryPanelStore.noteCustomerUpdated` を<b>誰も呼んでいなかった</b>こと ——
 * store には実装も単体テストも在り、すべて緑。例外も型エラーも出ない。
 * 「作った層の隣へ渡す 1 ホップが落ちる」型で、<b>動くことは繋がっていることの証拠にならない</b>。</p>
 *
 * <p><b>なぜ描画テストでは足りないか。</b> パネルは `NewSlip` が単独で持ち、
 * `SlipForm` とは props で繋がっていない（store 越し）。だから
 * SlipForm を描くテストからはパネルが見えず、呼び忘れても永遠に緑になる。</p>
 *
 * <p><b>なぜ id を渡すか。</b> パネルが映しているのは<b>いま編集した客とは限らない</b>
 * （候補一覧では、掛かっていない客も鉛筆で直せる）。id を渡さないと
 * 「A を直したら B の見出しが A の名前になる」が作れてしまう。</p>
 */
describe('SlipForm → 顧客履歴パネルの接線', () => {
  const code = codeOnly(SlipFormSource);

  it('主档更新の受け口からパネルへ知らせている', () => {
    expect(code).toMatch(/noteCustomerUpdated\s*\(/);
  });

  it('知らせるときは「どの客か」を必ず添える（第 1 引数が id）', () => {
    const call = code.match(/noteCustomerUpdated\s*\(([^)]*)/);
    expect(call).not.toBeNull();
    // updated.id / customer.id のような id を最初に渡していること
    expect(call![1]).toMatch(/\.id\s*,/);
  });

  it('受け口は handleCustomerUpdated の中にある（別経路で散らさない）', () => {
    const start = code.indexOf('const handleCustomerUpdated');
    expect(start).toBeGreaterThan(-1);
    const body = code.slice(start, start + 1600);
    expect(body).toMatch(/noteCustomerUpdated\s*\(/);
  });
});
