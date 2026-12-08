import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { tabParts } from './tabs';
import type { Draft } from './model';

const css = readFileSync(resolve(__dirname, 'dialog.css'), 'utf8');
const dlg = readFileSync(resolve(__dirname, 'dialog.ts'), 'utf8');
const rule = (sel: string) => { const i = css.indexOf(`${sel}{`); return i < 0 ? '' : css.slice(i, css.indexOf('}', i)); };

describe('標签条＝Web と同じ見た目（大王 11-19「照草稿全改」・草稿 LMK4hXtT ①）', () => {
  it('灰色の条（#e9eaee・下線）に、上だけ丸い 52px の標签', () => {
    expect(rule('.tabs')).toMatch(/background:#e9eaee/);
    expect(rule('.tabs')).toMatch(/border-bottom:1px solid #cdd3da/);
    expect(rule('.tab')).toMatch(/border-radius:10px 10px 0 0/);
    expect(rule('.tab')).toMatch(/height:52px/);
    expect(rule('.tab')).toMatch(/background:#f7f7f9/);
    expect(rule('.tab')).not.toMatch(/border:1px solid/); // 四辺の枠＝入力欄・下拉に見えた原因
  });
  it('選んだ標签は塗りつぶし（買取 #0071e3／販売 #ff7900）＋白字', () => {
    expect(rule('.tab.on.buy')).toMatch(/background:#0071e3/);
    expect(rule('.tab.on.sale')).toMatch(/background:#ff7900/);
    expect(rule('.tab.on')).toMatch(/color:#fff/);
    expect(css).not.toMatch(/\.tab\.on\{[^}]*inset 0 -3px/);
  });
  it('1 枚でも条を出す（Web と同じ・重開しても見える）＋右端に「＋」', () => {
    expect(dlg).not.toMatch(/const show = tabs\.length > 1/);
    expect(dlg).toMatch(/id = 'tab-new'/);
  });
  it('標签の中身: 買/売の札・車号・名前・状態', () => {
    const d = { slipType: 'SALE', plateNo: '1234', customerName: '見本商事', lines: [], clientId: 'c' } as unknown as Draft;
    expect(tabParts(d)).toEqual({ kind: 'sale', badge: '売', plate: '1234', name: '見本商事', status: '入力中' });
    const e = { slipType: 'PURCHASE', plateNo: '', customerName: '', lines: [], clientId: 'c' } as unknown as Draft;
    expect(tabParts(e)).toEqual({ kind: 'buy', badge: '買', plate: '', name: '新規伝票', status: '入力中' });
  });
});
