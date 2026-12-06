// @vitest-environment jsdom
//
// 🔴 手袋版の明細（当時 行 132・✕ 84×120／v2・278 で 行 126・✕ 列幅×116）が、低い画面（高さ < 700 → .fm-app.cmp）で旧い規則に負けていた（Codex P2 #1558・11-11）。
// `.fm-app.cmp .fm-table td{height:66px}`（0,3,1）が手袋版の `.fm-app .fm-table td{height:132px}`（0,2,1）に勝ち、
// 行は 66・✕ は 46×46・▼（gloveScrollTop は 1 行 132 で数える）は一押しで約 2 行跳んでいた。
// 文字列ではなく実際の勝ち負け（詳細度→出現順）で守る。
// 紙のメモ版（11-12）で「▸ 引く」の子行（104）は無くなった（皮重・ダスト・重量引は重量鍵盤の「引く」へ）。
import { describe, expect, it } from 'vitest';
import css from './field.css?raw';
import { cascadeWinner } from '../styles/cssCascadeKit';
import { GLOVE_STEP } from './fieldGlove';

const SRC = [{ name: 'field.css', css }];

function build(appCls: string) {
  document.body.innerHTML = `
    <div class="${appCls}"><div class="fm-box fm-items"><div class="fm-tablewrap"><table class="fm-table"><tbody>
      <tr id="main"><td id="name">品名</td><td class="fm-x" id="x"><button id="xb">✕</button></td></tr>
      <tr class="ask" id="ask"><td id="asktd">消す？</td></tr>
    </tbody></table></div></div></div>`;
  const $ = (id: string) => document.getElementById(id)!;
  const win = (id: string, prop: string) => cascadeWinner(SRC, $(id), prop, { width: 1333 })?.value;
  return { win };
}

describe('🔴 手袋版の明細は低い画面（cmp）でも同じ寸法', () => {
  for (const cls of ['fm-app', 'fm-app cmp', 'fm-app cmp tight', 'fm-app cmp sht', 'fm-app cmp nar']) {
    it(`${cls}: 行 ${GLOVE_STEP}（＝▼の一歩）・確認の行も同じ・✕ は列いっぱい×116`, () => {
      const { win } = build(cls);
      expect(GLOVE_STEP).toBe(126);
      expect(win('name', 'height')).toBe(`${GLOVE_STEP}px`);
      expect(win('asktd', 'height')).toBe(`${GLOVE_STEP}px`);
      expect(win('xb', 'height')).toBe('116px');
      expect(win('xb', 'width')).toBe('100%');
    });
  }

  it('字の大きさは cmp・nar の有無で変えない（重さ 46・品名の列 34・✕ 30）—— v2 は 1200 幅で寸法を決めた', () => {
    for (const cls of ['fm-app', 'fm-app cmp', 'fm-app nar', 'fm-app cmp nar']) {
      const { win } = build(cls);
      expect(win('x', 'font-size'), cls).toBe('46px');
      expect(win('xb', 'font-size'), cls).toBe('30px');
    }
    expect(build('fm-app cmp').win('name', 'font-size')).toBe('34px');
  });
});
