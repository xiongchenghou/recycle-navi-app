// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cellClickFocusTarget, focusCellInput } from './slipCellClickFocus';
import slipFormSrc from '../components/SlipForm.tsx?raw';
import { codeOnly } from './testing/sourceGuards';

const plain = { button: 0, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false };

function rowHtml(): string {
  return `
  <table><thead><tr><th id="h">品名</th></tr></thead><tbody><tr>
    <td id="no"><span role="button" id="rowno">1</span></td>
    <td id="prod"><div id="prodWrap"><input data-entry-field="productName" id="pIn"><button id="sel">▾</button></div></td>
    <td id="gross"><div id="grossWrap"><input data-entry-field="grossWeight" id="gIn" value="12.5"><span id="gKg">kg</span></div></td>
    <td id="dust"><div><input data-entry-field="dustRate" id="rate"></div><div><input data-entry-field="dustDeduction" id="dkg"></div></td>
    <td id="off"><div id="offWrap"><input data-entry-field="emptyWeight" id="tIn" disabled></div></td>
    <td id="net" data-sel-row="0" data-sel-col="4.5"><span id="netTxt">---</span></td>
    <td id="ro"><input data-entry-field="amount" id="aIn" readonly></td>
  </tr></tbody></table>`;
}

function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`no #${id}`);
  return el;
}

afterEach(() => { document.body.innerHTML = ''; window.getSelection()?.removeAllRanges(); });

describe('cellClickFocusTarget —— 格の余白を押したら入力欄へ（/evolve 段 2）', () => {
  it('🔴 格の余白（td 自身・入力欄を包む div・単位の字）を押したらその格の入力欄', () => {
    document.body.innerHTML = rowHtml();
    expect(cellClickFocusTarget($('gross'), 0, plain)?.id).toBe('gIn');
    expect(cellClickFocusTarget($('grossWrap'), 0, plain)?.id).toBe('gIn');
    expect(cellClickFocusTarget($('gKg'), 0, plain)?.id).toBe('gIn');
    expect(cellClickFocusTarget($('prodWrap'), 0, plain)?.id).toBe('pIn');
  });

  it('本物の操作物を押したときは何もしない（その物に任せる）', () => {
    document.body.innerHTML = rowHtml();
    expect(cellClickFocusTarget($('gIn'), 0, plain)).toBeNull();
    expect(cellClickFocusTarget($('sel'), 0, plain)).toBeNull();
    expect(cellClickFocusTarget($('rowno'), 0, plain)).toBeNull();
  });

  it('修飾キー付き（セル選択の手勢）・左以外の釦では何もしない', () => {
    document.body.innerHTML = rowHtml();
    for (const k of ['shiftKey', 'ctrlKey', 'metaKey', 'altKey'] as const) {
      expect(cellClickFocusTarget($('gross'), 0, { ...plain, [k]: true })).toBeNull();
    }
    expect(cellClickFocusTarget($('gross'), 0, { ...plain, button: 2 })).toBeNull();
  });

  it('閉じた入力欄（disabled・readOnly）・入力欄の無い格・表頭では何もしない', () => {
    document.body.innerHTML = rowHtml();
    expect(cellClickFocusTarget($('offWrap'), 0, plain)).toBeNull();
    expect(cellClickFocusTarget($('ro'), 0, plain)).toBeNull();
    expect(cellClickFocusTarget($('netTxt'), 0, plain)).toBeNull();
    expect(cellClickFocusTarget($('no'), 0, plain)).toBeNull();
    expect(cellClickFocusTarget($('h'), 0, plain)).toBeNull();
    expect(cellClickFocusTarget(null, 0, plain)).toBeNull();
  });

  it('入力欄が 2 つある格（ダスト＝率と kg）は押した点に横で近い方', () => {
    document.body.innerHTML = rowHtml();
    const rect = (l: number, r: number) => () => ({ left: l, right: r, top: 0, bottom: 10, width: r - l, height: 10, x: l, y: 0, toJSON: () => ({}) }) as DOMRect;
    ($('rate') as HTMLInputElement).getBoundingClientRect = rect(100, 140);
    ($('dkg') as HTMLInputElement).getBoundingClientRect = rect(150, 200);
    expect(cellClickFocusTarget($('dust'), 120, plain)?.id).toBe('rate');
    expect(cellClickFocusTarget($('dust'), 210, plain)?.id).toBe('dkg');
    expect(cellClickFocusTarget($('dust'), 147, plain)?.id).toBe('dkg');
  });

  it('文字を選んでいる最中（写すつもり）は焦点を動かさない', () => {
    document.body.innerHTML = rowHtml();
    const range = document.createRange();
    range.selectNodeContents($('gKg'));
    window.getSelection()?.addRange(range);
    expect(cellClickFocusTarget($('gross'), 0, plain)).toBeNull();
  });

  // 変異検査 11-18: 「格の入力欄は、その格の中の td に直接属する物だけ」を外しても緑のままだった
  it('🔴 格の中に入れ子の表があっても、内側の格の入力欄へは飛ばない（外側の格の余白は何もしない）', () => {
    document.body.innerHTML = `<table><tbody><tr><td id="outer"><span id="outerTxt">合計</span>
      <table><tbody><tr><td id="inner"><input data-entry-field="grossWeight" id="innerIn"></td></tr></tbody></table>
    </td></tr></tbody></table>`;
    expect(cellClickFocusTarget($('outerTxt'), 0, plain), '外側の格には自分の入力欄が無い').toBeNull();
    expect(cellClickFocusTarget($('inner'), 0, plain)?.id, '内側の格はその入力欄').toBe('innerIn');
  });
});

describe('focusCellInput', () => {
  it('焦点を入れ、カーソルは末尾（打ち足せる位置）', () => {
    document.body.innerHTML = rowHtml();
    const g = $('gIn') as HTMLInputElement;
    focusCellInput(g);
    expect(document.activeElement).toBe(g);
    expect(g.selectionStart).toBe(g.value.length);
    expect(g.selectionEnd).toBe(g.value.length);
  });
});

describe('配線: 開単の明細の表が押した点をこの判断へ渡している', () => {
  const CODE = codeOnly(slipFormSrc);
  it('<table> の onClick が cellClickFocusTarget → focusCellInput', () => {
    const at = CODE.indexOf('<table ref={tableRef}');
    expect(at).toBeGreaterThan(-1);
    const tag = CODE.slice(at, CODE.indexOf('<thead>', at));
    expect(tag).toMatch(/onClick=\{event => \{\s*const input = cellClickFocusTarget\(event\.target, event\.clientX, event\);\s*if \(input\) focusCellInput\(input\);/);
  });
});
