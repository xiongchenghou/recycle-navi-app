// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { vehicleGroupClickFocusTarget, VEHICLE_GROUP_BLANK } from './vehicleGroupClickFocus';
import slipFormSrc from '../components/SlipForm.tsx?raw';
import { codeOnly } from './testing/sourceGuards';

const plain = { button: 0, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false };

/** SlipForm の「01 車両情報」の組と同じ骨組み（クラス名は本物と同じ） */
function groupHtml({ disabled = false, readOnly = false } = {}): string {
  return `
  <div id="group" class="entry-form__vehicle-group" role="group">
    <h3 id="title" class="entry-form__group-title"><span id="num" aria-hidden="true">01</span>車両情報</h3>
    <div id="plate" class="entry-form__plate">
      <div id="head" class="entry-form__plate-head">
        <label id="lbl" class="sr-only">車号</label>
        <button id="clear" type="button" data-testid="clear-slip-button"><svg id="clearIcon"></svg><span id="clearTxt">クリア</span></button>
      </div>
      <div id="field" class="relative group/field" data-vehicle-blank>
        <input id="plateIn" ${disabled ? 'disabled' : ''} ${readOnly ? 'readonly' : ''}>
        <div id="dropdown"><div id="candRow"><span id="candName">合成客</span></div></div>
      </div>
    </div>
  </div>`;
}

function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`no #${id}`);
  return el;
}
const plateIn = () => $('plateIn') as HTMLInputElement;

afterEach(() => { document.body.innerHTML = ''; window.getSelection()?.removeAllRanges(); });

describe('vehicleGroupClickFocusTarget —— 「01 車両情報」の見出し・空白を押したら車号へ（診断 11-14 UX-021・大王 11-16 卡）', () => {
  it('🔴 見出し（番号・文字）・組の空白・車号の列の空白を押したら車号の入力欄', () => {
    document.body.innerHTML = groupHtml();
    for (const id of ['title', 'num', 'group', 'plate', 'head', 'field']) {
      expect(vehicleGroupClickFocusTarget($(id), plateIn(), plain)?.id, id).toBe('plateIn');
    }
  });

  it('🔴 クリアの釦（中の絵・文字も）は押しても車号へ行かない（釦に任せる）', () => {
    document.body.innerHTML = groupHtml();
    for (const id of ['clear', 'clearIcon', 'clearTxt']) {
      expect(vehicleGroupClickFocusTarget($(id), plateIn(), plain), id).toBeNull();
    }
  });

  it('車号そのもの・label・候補の行など空白でない所は何もしない', () => {
    document.body.innerHTML = groupHtml();
    for (const id of ['plateIn', 'lbl', 'dropdown', 'candRow', 'candName']) {
      expect(vehicleGroupClickFocusTarget($(id), plateIn(), plain), id).toBeNull();
    }
  });

  it('🔴 記入済み（車号が disabled／readOnly）の伝票は動かない', () => {
    document.body.innerHTML = groupHtml({ disabled: true });
    expect(vehicleGroupClickFocusTarget($('title'), plateIn(), plain)).toBeNull();
    document.body.innerHTML = groupHtml({ readOnly: true });
    expect(vehicleGroupClickFocusTarget($('title'), plateIn(), plain)).toBeNull();
  });

  it('修飾キー・左以外の釦・文字を選んでいる最中・入力欄が無いときは何もしない', () => {
    document.body.innerHTML = groupHtml();
    expect(vehicleGroupClickFocusTarget($('title'), plateIn(), { ...plain, shiftKey: true })).toBeNull();
    expect(vehicleGroupClickFocusTarget($('title'), plateIn(), { ...plain, metaKey: true })).toBeNull();
    expect(vehicleGroupClickFocusTarget($('title'), plateIn(), { ...plain, button: 2 })).toBeNull();
    expect(vehicleGroupClickFocusTarget($('title'), null, plain)).toBeNull();
    const range = document.createRange();
    range.selectNodeContents($('title'));
    window.getSelection()?.addRange(range);
    expect(vehicleGroupClickFocusTarget($('title'), plateIn(), plain)).toBeNull();
  });

  it('見出しの中に将来釦が足されても、その釦は車号へ送らない（釦に任せる）', () => {
    document.body.innerHTML = groupHtml();
    $('title').insertAdjacentHTML('beforeend', '<button id="titleBtn" type="button"><span id="titleBtnTxt">?</span></button>');
    expect(vehicleGroupClickFocusTarget($('titleBtn'), plateIn(), plain)).toBeNull();
    expect(vehicleGroupClickFocusTarget($('titleBtnTxt'), plateIn(), plain)).toBeNull();
  });

  it('組の外は何もしない', () => {
    document.body.innerHTML = `${groupHtml()}<div id="outside"></div>`;
    expect(vehicleGroupClickFocusTarget($('outside'), plateIn(), plain)).toBeNull();
  });

  // 変異検査 11-18: 「組の中か」を外しても上の 1 本は緑だった（外の div は空白の印を持たないので手前で落ちる）
  it('🔴 他の組（02 顧客情報など）の見出し・空白の印は、車両の組の外なので車号へ送らない', () => {
    document.body.innerHTML = `${groupHtml()}
      <div class="entry-form__group"><h3 id="otherTitle" class="entry-form__group-title"><span id="otherNum">02</span>顧客情報</h3>
      <div id="otherBlank" data-vehicle-blank></div></div>`;
    for (const id of ['otherTitle', 'otherNum', 'otherBlank']) {
      expect(vehicleGroupClickFocusTarget($(id), plateIn(), plain), id).toBeNull();
    }
  });

  it('空白と見なす所は見出し・組・車号の列とその頭だけ（候補の一覧や預填の札を空白扱いしない）', () => {
    expect(VEHICLE_GROUP_BLANK).toBe('.entry-form__vehicle-group, .entry-form__group-title, .entry-form__plate, .entry-form__plate-head, [data-vehicle-blank]');
  });
});

describe('SlipForm の配線', () => {
  const src = codeOnly(slipFormSrc);
  it('🔴 「01 車両情報」の組の onClick が判断を呼び、車号の入力欄へ焦点を入れる', () => {
    const start = src.indexOf('className="entry-form__vehicle-group"');
    expect(start, '車両情報の組が見つからない').toBeGreaterThan(-1);
    const tag = src.slice(start, src.indexOf('}}>', start));
    expect(tag).toContain('vehicleGroupClickFocusTarget(event.target, plateNoInputRef.current, event)');
    expect(tag).toContain('focusCellInput(');
  });
  it('🔴 車号の欄を包む div は空白の印を持つ（ここを押しても車号へ）', () => {
    const at = src.indexOf('ref={plateFieldRef}');
    expect(at).toBeGreaterThan(-1);
    expect(src.slice(src.lastIndexOf('<div', at), at + 80)).toContain('data-vehicle-blank');
  });
});
