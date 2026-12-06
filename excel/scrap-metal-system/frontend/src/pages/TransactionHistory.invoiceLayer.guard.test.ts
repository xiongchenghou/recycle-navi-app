import { describe, it, expect } from 'vitest';
import transactionHistorySrc from './TransactionHistory.tsx?raw';
import customerDetailModalSrc from '../components/CustomerDetailModal.tsx?raw';
import modalSrc from '../components/ui/Modal.tsx?raw';
import { codeOnly } from '../utils/testing/sourceGuards';

/**
 * 国税庁の登録番号 picker が<b>層帳簿に載っている</b>ことを字面で固定する。
 *
 * <p><b>なぜ「開いている間は黙る」だけでは足りないか</b>（2026-09-03 の合流で実際に踏んだ）:
 * 宿主の Escape は `topLayer()` しか見ない形になった。`ui/Modal` は<b>自分では
 * `useLayer` に載らない</b>ので、picker を層として登録し忘れると `topLayer()` は
 * その<b>背後の層</b>（伝票詳細・顧客ページ）を返し、番号を探すのをやめただけの
 * Escape 1 回でそちらが閉じる。picker は自前の Escape を持つので、
 * 帳簿に載せる目的は「閉じ方を書くこと」ではなく<b>奥を守ること</b>。</p>
 *
 * <p>この形は描画テストでは出しにくい（picker を開くには国税庁の照会をモックした上で
 * 宿主ごと描く必要がある）ので、宿主側の1行が消えていないかを字面で見る。</p>
 */
describe('登録番号 picker は層帳簿に載る', () => {
  it('前提: ui/Modal 自身は useLayer に載らない（この守衛が要る理由）', () => {
    expect(codeOnly(modalSrc)).not.toContain('useLayer');
  });

  it('取引履歴: history:invoicePicker が invoicePickerOpen で登録される', () => {
    const code = codeOnly(transactionHistorySrc);
    expect(code).toContain("useLayer('history:invoicePicker', invoicePickerOpen)");
  });

  it('取引履歴: 層ごとの早退条件を宿主へ並べる旧方式へ戻っていない', () => {
    const code = codeOnly(transactionHistorySrc);
    // 旧方式（子の層に原理的に届かない）。戻すと picker 以外の層でまた壊れる
    expect(code).not.toContain('if (invoicePickerOpen) return;');
    expect(code).toContain('topLayer()');
  });

  it('顧客詳細: invoice-picker が innerLayer の一部になっている', () => {
    const code = codeOnly(customerDetailModalSrc);
    const at = code.indexOf('const innerLayer =');
    expect(at).toBeGreaterThan(0);
    const expr = code.slice(at, code.indexOf(';', at));
    expect(expr).toContain('invoicePickerOpen');
    // 整块編集（2026-10-25）は層に積まない —— 積むとブラウザの戻るが宿主へ届かず黙って消える。
    // その代わり、最前面の Escape が編集中なら「編集を抜ける」（requestLeave(exitEdit)）へ読み替える
    expect(expr).not.toContain('editing');
    expect(code).toMatch(/if \(editing\) requestLeave\(exitEdit\);\s*else requestClose\(\);/);
    expect(expr).toContain('editFeatures');
    // 帳簿への登録と Escape 守衛が同じ式から派生していること
    expect(code).toContain("useLayer('customer-detail:inner', innerLayer !== null)");
    // ⚠️ 以前は `e.key === 'Escape' && !innerLayer` の 1 行を字面で探していたが、
    //     この画面の守衛は document への listener（早期 return の形）へ移った。
    //     見るべきは書き方ではなく「Escape の判定が innerLayer を通ること」なので、
    //     ハンドラを切り出して中を見る（全文 toContain だと無関係な出現でも通る）。
    const escAt = code.indexOf("if (e.key !== 'Escape') return;");
    expect(escAt, 'Escape ハンドラが見つからない').toBeGreaterThan(0);
    const handler = code.slice(escAt, escAt + 260);
    // ⚠️ 以前はここで `if (innerLayer) return;` の 1 行を字面で求めていたが、
    //    2026-09-18 にその行は**死んでいた**（帳簿への登録が同じ effect 群の先に走るので
    //    `isTopLayer(layerToken)` が必ず false になり、結論を変えない）ため外した。
    //    守るべきは「Escape が帳簿を通ること」と「innerLayer がその帳簿へ繋がっていること」で、
    //    後者は上の `useLayer('customer-detail:inner', innerLayer !== null)` の断言が持つ。
    //    書き方（どの 1 行が在るか）ではなく、その 2 つの繋がりを見る。
    expect(handler, '死んだ早退が復活している（帳簿より前に結論を出してはいけない）')
      .not.toContain('if (innerLayer) return;');
    // ⚠️ 以前は `topLayer()` を字面で探していたが、判定は「最前面が自分の内層で<b>ない</b>なら
    //    閉じる」という白名単から「<b>自分が</b>最前面か」の正面の問いへ移した
    //    （白名単は宿主が自分の上に開いた層を素通りする）。見るべきは帳簿を通ること。
    expect(handler, '帳簿を見ていない').toContain('isTopLayer(layerToken)');
  });
});
