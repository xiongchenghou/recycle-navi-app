import { describe, it, expect } from 'vitest';
import SlipFormSource from './SlipForm.tsx?raw';
import { codeOnly } from '../utils/testing/sourceGuards';

/**
 * 再読込のあとも、掛かっている客の履歴入口を出す（大王裁定 2026-09-16）。
 *
 * <p><b>何が起きていたか。</b> 「🕓N 回」の小札は `customerEvidence`（回数・金額）が
 * 在るときだけ出る。この材料は<b>客を選んだその瞬間</b>にしか入らず、
 * 下書きから戻したタブには入らない —— 実ブラウザで再読込すると、
 * 客は掛かったまま<b>入口だけ消えた</b>。押せる物が消えるのは
 * 「入口が時々しか無い」＝<b>使う人から見れば壊れている</b>。</p>
 *
 * <p><b>なぜ既存の 2 つの効果では足りないか。</b> 読み仮名の効果は
 * `customerNameKana` が空のときだけ、登録番号の効果は
 * `customerInvoiceRegistration` が `undefined` のときだけ動く。
 * 下書きはどちらも控えているので、<b>再読込では両方とも走らない</b>。</p>
 *
 * <p><b>なぜ描画テストでは足りないか。</b> 下書きからの復元は
 * store と localStorage を跨ぐ経路で、SlipForm を単体で描くテストでは
 * 「材料が無いタブ」を作らないと再現しない。落ちた形（効果の条件）を字面で留める。</p>
 */
describe('SlipForm — 再読込後の履歴入口', () => {
  const code = codeOnly(SlipFormSource);

  it('材料が無いときに取り直す効果が在る', () => {
    // customerEvidence が今のタブの客の物でないなら引き直す、という判断
    expect(code).toMatch(/customerEvidence\?\.customerId\s*[!=]==\s*tabCustomerId/);
  });

  it('引き直しは客が居るときだけ（客の無いタブで問い合わせない）', () => {
    const i = code.search(/customerEvidence\?\.customerId\s*[!=]==\s*tabCustomerId/);
    expect(i).toBeGreaterThan(-1);
    const around = code.slice(Math.max(0, i - 300), i + 60);
    expect(around).toMatch(/!tabCustomerId/);
  });

  // 登録番号の効果が同じ客を引きに行く場面では走らない。両方走ると同じ問い合わせが
  // 2 本同時に飛び、片方が失敗した日に画面が「確認中…」のまま固まる（実際に赤くなった）
  it('登録番号の取得と重ならない（同じ問い合わせを 2 本出さない）', () => {
    const i = code.search(/customerEvidence\?\.customerId\s*[!=]==\s*tabCustomerId/);
    expect(i).toBeGreaterThan(-1);
    const around = code.slice(Math.max(0, i - 300), i + 60);
    expect(around).toMatch(/tabCustomerInvoiceReg\s*===\s*undefined/);
  });
});
