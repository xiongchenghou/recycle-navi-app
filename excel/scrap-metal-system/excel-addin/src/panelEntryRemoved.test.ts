import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// 大王 11-18（統括窗経由）: 面板の「この面板で打つ（小さい画面）」は無くす。面板は大窓を開くのと見張りだけ。
// 残骸があると開単の道が二通りになる（保存・印刷・確認の箱が二重）ので、形で守る。
const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');

describe('面板の小さい開単画面が残っていない', () => {
  const html = read('../taskpane.html');
  const ts = read('main.ts');
  const css = read('style.css');

  it('taskpane.html に入力欄・印刷画面・確認の箱が無い', () => {
    for (const id of ['lc-here', 'f-plate', 'f-customer', 'f-product', 'f-gross', 'lines', 'sugg', 'b-save', 'b-new', 'print', 'p-frame', 'pc', 'pc-ok']) {
      expect(html, id).not.toContain(`id="${id}"`);
    }
    expect(html).not.toContain('この面板で打つ');
    expect(html).not.toContain('form-part');
    expect(html).toContain('id="lc-open"'); // 読めている証拠: 大窓を開く入口は残る
    expect(html).toContain('id="lc-fix"');
  });
  it('main.ts に面板開単の関数が無い・大窓の保存の芯は残る', () => {
    for (const s of ['function saveAndPrint', 'function printSlip', 'function lookupPlate', 'function onEnter', 'function renderSugg', 'function readLine', 'function newSlip', 'function pcOk', 'function showSheetPrint', 'paneKept', 'writeGrid', "$('lc-here')", 'この面板で打つ']) {
      expect(ts, s).not.toContain(s);
    }
    expect(ts).toContain('async function saveCore');
    expect(ts).toContain('function openBig()');
    expect(ts).toContain("case 'save'");
  });
  it('大窓が開けないときの出口: もう一度「開単」・それでもだめなら Web（面板の小画面へは逃がさない）', () => {
    const open = ts.slice(ts.indexOf('function openBig()'), ts.indexOf('\n}\n', ts.indexOf('function openBig()')));
    expect(open).toMatch(/why = `大きい画面を開けませんでした/);
    expect(open).toMatch(/lc-err'\)\.textContent = `\$\{why\}。もう一度「開単」[^`]*Web/);
    expect(open).toContain('showFallback(why)'); // 面板が隠れていても理由を前に出す（11-19）
  });
  it('🔴 main.ts が触る id はすべて taskpane.html にある（11-18 実機: 消した #print を showEntry が触って落ち、入力者の行が空になった）', () => {
    const ids = [...new Set([...ts.matchAll(/\$(?:<\w+>)?\('([\w-]+)'\)/g)].map((m) => m[1]))];
    expect(ids.length).toBeGreaterThan(10); // 空振りしない
    expect(ids.filter((id) => !html.includes(`id="${id}"`))).toEqual([]);
  });
  it('style.css に .here / .form-part の切替が無い', () => {
    expect(css).not.toMatch(/\.here\b/);
    expect(css).not.toMatch(/\.form-part/);
    expect(css).toMatch(/\.launch/); // 読めている証拠
  });
  it('面板専用の「伝票」見るだけシートの書き手は消した（sheet.ts / excel.ts の writeGrid）', () => {
    expect(existsSync(resolve(__dirname, 'sheet.ts'))).toBe(false);
    expect(read('excel.ts')).not.toContain('writeGrid');
    expect(read('excel.ts')).toContain('export function inExcel'); // 他が使う方は残る
  });
});
