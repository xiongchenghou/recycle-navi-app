// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { scaleFocusOf } from './scaleTake';

function table(): HTMLTableElement {
  const t = document.createElement('table');
  t.innerHTML = '<tr>' + [0, 1, 2, 3].map(c => `<td><input data-row="4" data-col="${c}"></td>`).join('') + '</tr>';
  document.body.appendChild(t);
  return t;
}

describe('scaleFocusOf（開関が後から ON になったとき、すでに焦点のある欄にも札を出す）', () => {
  it('表の中の欄は列を問わず返す（札が隠すダスト・重量引に居ることも判るように・裁定 215）', () => {
    const t = table();
    const inputs = t.querySelectorAll('input');
    expect(scaleFocusOf(inputs[1], t)).toEqual({ row: 4, col: 1, input: inputs[1] });
    expect(scaleFocusOf(inputs[2], t)).toEqual({ row: 4, col: 2, input: inputs[2] });
    expect(scaleFocusOf(inputs[0], t)).toEqual({ row: 4, col: 0, input: inputs[0] });
    expect(scaleFocusOf(inputs[3], t)).toEqual({ row: 4, col: 3, input: inputs[3] });
  });
  it('表の外・入力欄でない・焦点なしは null', () => {
    const t = table();
    const outside = document.createElement('input');
    outside.dataset.col = '1';
    document.body.appendChild(outside);
    expect(scaleFocusOf(outside, t)).toBeNull();
    expect(scaleFocusOf(t.querySelector('td'), t)).toBeNull();
    expect(scaleFocusOf(null, t)).toBeNull();
    expect(scaleFocusOf(t.querySelector('input'), null)).toBeNull();
  });
});
