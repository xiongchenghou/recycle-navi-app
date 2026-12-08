import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { noAutocorrect } from './pickerInputs';

const tick = () => new Promise((r) => setTimeout(r, 0));
const attrs = (el: Element) => ['autocorrect', 'autocapitalize', 'spellcheck'].map((a) => el.getAttribute(a));

describe('noAutocorrect（macOS の自動更正の小泡を出さない・frontend は変えない）', () => {
  it('すでにある文字入力に付ける', () => {
    document.body.innerHTML = '<input id="a"><input id="b" type="text"><input id="c" type="search"><textarea id="d"></textarea>';
    const stop = noAutocorrect(document.body);
    for (const id of ['a', 'b', 'c', 'd']) expect(attrs(document.getElementById(id)!)).toEqual(['off', 'off', 'false']);
    stop();
  });
  it('あとから出てきた入力（検索欄は開くたびに作られる）にも付ける', async () => {
    document.body.innerHTML = '<div id="root"></div>';
    const stop = noAutocorrect(document.body);
    const wrap = document.createElement('div');
    wrap.innerHTML = '<label><input id="late" placeholder="品名"></label>';
    document.getElementById('root')!.appendChild(wrap);
    await tick();
    expect(attrs(document.getElementById('late')!)).toEqual(['off', 'off', 'false']);
    stop();
  });
  it('数字・チェック等は触らない', () => {
    document.body.innerHTML = '<input id="n" type="checkbox"><input id="p" type="number">';
    const stop = noAutocorrect(document.body);
    expect(attrs(document.getElementById('n')!)).toEqual([null, null, null]);
    expect(attrs(document.getElementById('p')!)).toEqual([null, null, null]);
    stop();
  });
  it('picker/main.tsx が起動時に呼ぶ', () => {
    const src = fs.readFileSync(path.resolve(__dirname, 'picker/main.tsx'), 'utf8');
    expect(src).toMatch(/import \{ noAutocorrect \} from '\.\.\/pickerInputs'/);
    expect(src).toMatch(/^noAutocorrect\(document\.body\);/m);
  });
});
