// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { isOutsideGridPane, popDelta } from './productBoard';

describe('popDelta（ブラウザの戻るを取り消す歩数）', () => {
  it('戻る・進むの歩数を返し、位置が読めない／動いていないときは null', () => {
    expect(popDelta(3, 4)).toBe(-1);
    expect(popDelta(5, 3)).toBe(2);
    expect(popDelta(3, 3)).toBeNull();
    expect(popDelta(undefined, 3)).toBeNull();
    expect(popDelta(3, null)).toBeNull();
  });
});

describe('isOutsideGridPane（10-31：編集欄の外を押したら閉じる）', () => {
  const build = () => {
    document.body.innerHTML = `
      <div id="pane" data-grid-overlay=""><input id="in" /></div>
      <button id="name" data-open-product=""><span id="nameText">鉄くず</span></button>
      <div role="dialog"><button id="dlg">保存</button></div>
      <div id="cell">44</div>
      <ul role="listbox"><li id="opt" role="option">タンク</li></ul>
      <div data-pane-popup=""><span id="pop">候補</span></div>
      <a id="link" href="/cash">現金</a><button id="tab" data-leave-guard="">競合</button>`;
    return document.getElementById('pane');
  };
  const el = (id: string) => document.getElementById(id);
  it('欄の外の格は外', () => { const pane = build(); expect(isOutsideGridPane(el('cell'), pane)).toBe(true); });
  it('欄の中・品名（中の字も）・重なった窓・リンクと上のタブ・欄の浮き層は外ではない', () => {
    const pane = build();
    expect(isOutsideGridPane(el('in'), pane)).toBe(false);
    expect(isOutsideGridPane(el('nameText'), pane)).toBe(false);
    expect(isOutsideGridPane(el('dlg'), pane)).toBe(false);
    expect(isOutsideGridPane(el('link'), pane)).toBe(false);
    expect(isOutsideGridPane(el('tab'), pane)).toBe(false);
    expect(isOutsideGridPane(el('opt'), pane)).toBe(false);
    expect(isOutsideGridPane(el('pop'), pane)).toBe(false);
  });
  it('欄が無ければ何も外ではない', () => { build(); expect(isOutsideGridPane(el('cell'), null)).toBe(false); });
});
