import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const css = readFileSync(resolve(__dirname, 'dialog.css'), 'utf8');
const html = readFileSync(resolve(__dirname, '..', 'dialog.html'), 'utf8');
const rule = (sel: string) => { const i = css.indexOf(`${sel}{`); return i < 0 ? '' : css.slice(i, css.indexOf('}', i)); };

describe('取引区分・支払方法＝Web の値（大王 11-19「照草稿全改」・草稿 LMK4hXtT ②③）', () => {
  it('取引区分: 15px/650・角 4px・選択は買取 #147947／販売 #b6530a', () => {
    expect(rule('#seg-type button')).toMatch(/font-size:15px/);
    expect(rule('#seg-type button')).toMatch(/font-weight:650/);
    expect(rule('#seg-type button')).toMatch(/border-radius:4px/);
    expect(rule('#seg-type button.on[data-v="PURCHASE"]')).toMatch(/background:#147947/);
    expect(rule('#seg-type button.on[data-v="SALE"]')).toMatch(/background:#b6530a/);
  });
  it('支払方法: つながった一組（角 8px・隙間なし）・高さ 38px', () => {
    expect(rule('#seg-pay')).toMatch(/border-radius:8px/);
    expect(rule('#seg-pay')).toMatch(/gap:0/);
    expect(rule('#seg-pay')).toMatch(/padding:0/);
    expect(rule('#seg-pay button')).toMatch(/height:38px/);
    expect(rule('#seg-pay button+button')).toMatch(/border-left:1px solid/);
  });
  it('支払方法ごとの選択色（現金 #0071e3・月結 #a65a08・振込 #0f6471）', () => {
    expect(rule('#seg-pay button.on[data-v="CASH"]')).toMatch(/background:#0071e3/);
    expect(rule('#seg-pay button.on[data-v="MONTHLY"]')).toMatch(/background:#a65a08/);
    expect(rule('#seg-pay button.on[data-v="TRANSFER"]')).toMatch(/background:#0f6471/);
  });
  it('後日払いは足さない（11-17 裁定）', () => {
    expect(html).not.toMatch(/後日/);
    expect(html.match(/<div class="seg" id="seg-pay"[\s\S]*?<\/div>/)?.[0].match(/<button/g)?.length).toBe(3);
  });
});
