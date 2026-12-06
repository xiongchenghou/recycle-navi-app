import { describe, expect, it } from 'vitest';
import slipFormSrc from './SlipForm.tsx?raw';
import dropdownSrc from './CustomerSearchDropdown.tsx?raw';
import panelSrc from './customer/CustomerHistoryPanel.tsx?raw';
import { CUSTOMER_HISTORY_TRIGGER_ATTR, customerHistoryTriggerProps } from './customerHistoryTrigger';

/**
 * 顧客履歴パネルの<b>引き金</b>が守るべき 2 つを、ソースを読んで固定する。
 *
 * <h2>なぜ描画テストでは足りないのか</h2>
 *
 * <p>壊れ方が<b>例外もテスト失敗も出さない</b>から。引き金を 1 つ足した人が
 * 印を付け忘れると、その釦は「押しても閉じない」だけになる ——
 * `CustomerHistoryPanel.render.test.tsx` は自前で作った偽の釦を押しているので、
 * 実際の画面の釦が印を持っているかは<b>一度も見ていない</b>。</p>
 *
 * <p>同じ理由で `openFor` と `toggleFor` の取り違えも静かに通る。どちらも開くので、
 * 開く経路しか見ていないテストは全部緑のまま「閉じられない釦」が残る
 * （このリポジトリが繰り返している「同じ判断が 2 か所にあって片方だけ直る」形）。</p>
 */

/** コメントを外す —— このリポジトリは注記に禁止形そのものを書くので、外さないと誤読する */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

const TRIGGERS = [
  // 顧客名の横の「N 回」は大王 2026-10-08 ①で廃止（SlipForm は引き金ではなくなった）
  { name: 'CustomerSearchDropdown.tsx（候補行の ¥累計）', src: dropdownSrc },
] as const;

describe('顧客履歴パネルの引き金', () => {
  // 取りこぼしが「0 件」に化けないよう、母数と検索手法の妥当性を先に取る
  it('走査対象のソースが実際に読めている（陽性対照）', () => {
    expect(TRIGGERS).toHaveLength(1);
    for (const { name, src } of TRIGGERS) {
      expect(src.length, name).toBeGreaterThan(1000);
      expect(stripComments(src), name).toContain('useCustomerHistoryPanelStore');
    }
    // コメント外しが効いていること（外さないと下の否定断言が嘘になる）
    expect(stripComments('/* openFor */ const a = 1;')).not.toContain('openFor');
    expect(stripComments('// openFor\nconst a = 1;')).not.toContain('openFor');
  });

  it.each(TRIGGERS)('$name は toggleFor を呼ぶ（openFor ではない）', ({ src }) => {
    const code = stripComments(src);
    expect(code).toContain('s.toggleFor');
    // openFor は「出すことしか意味しない」入口の物。引き金が使うと閉じられなくなる
    expect(code).not.toContain('s.openFor');
  });

  it.each(TRIGGERS)('$name は引き金の印を撒いている', ({ src }) => {
    const code = stripComments(src);
    expect(code).toContain('customerHistoryTriggerProps');
    expect(code).toContain("from './customerHistoryTrigger'");
  });

  it('パネル側は属性名を直書きせず、同じ定数を読む', () => {
    const code = stripComments(panelSrc);
    expect(code).toContain('CUSTOMER_HISTORY_TRIGGER_ATTR');
    // 文字列を書き写すと、片方だけ改名したときに静かに効かなくなる
    expect(code).not.toContain("'data-customer-history-trigger'");
  });

  it('撒く属性名と、パネルが探す属性名は同じ 1 つ', () => {
    expect(Object.keys(customerHistoryTriggerProps)).toEqual([CUSTOMER_HISTORY_TRIGGER_ATTR]);
  });
});

describe('顧客名の横の「N 回」の廃止（大王 2026-10-08 ①）', () => {
  it('SlipForm は履歴パネルの引き金を持たない', () => {
    const code = stripComments(slipFormSrc);
    expect(code).not.toContain('customerHistoryTriggerProps');
    expect(code).not.toContain('s.toggleFor');
  });
});
