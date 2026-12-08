import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { footTotals } from './gridFoot';
import { emptyLine, newDraft } from './model';

const css = readFileSync(resolve(__dirname, 'dialog.css'), 'utf8');
const meter = readFileSync(resolve(__dirname, 'scaleMeter.css'), 'utf8');
const html = readFileSync(resolve(__dirname, '..', 'dialog.html'), 'utf8');
const ts = readFileSync(resolve(__dirname, 'dialog.ts'), 'utf8');
const rule = (src: string, sel: string) => { const i = src.indexOf(`${sel}{`); return i < 0 ? '' : src.slice(i, src.indexOf('}', i)); };

describe('品目表＝Web（草稿 LMK4hXtT ⑦）', () => {
  it('選んだ格は #dbeafe＋2px #0071e3 の枠（暗い画面は token）', () => {
    expect(css).toMatch(/--selbg:#dbeafe/);
    const f = rule(css, '.grid input:focus');
    expect(f).toMatch(/background:var\(--selbg\)/);
    expect(f).toMatch(/outline:2px solid #0071e3/);
    expect(f).toMatch(/outline-offset:-2px/);
  });
  it('中身のある行は左に 3px の青', () => {
    expect(rule(css, '.grid tr:not(.empty) td.n')).toMatch(/box-shadow:inset 3px 0 0 var\(--blue\)/);
  });
  it('表の最後に「合計」行（総重量・正味・金額を各列の真下に・下に貼り付く）', () => {
    expect(html).toMatch(/<tfoot[\s\S]*合計[\s\S]*id="f-gross"[\s\S]*id="f-net"[\s\S]*id="f-amt"[\s\S]*<\/tfoot>/);
    const td = rule(css, '.grid tfoot td');
    expect(td).toMatch(/position:sticky/);
    expect(td).toMatch(/bottom:0/);
    expect(td).toMatch(/background:var\(--footbg\)/);
    expect(td).toMatch(/border-top:2px solid var\(--footline\)/);
    expect(css).toMatch(/--footbg:#eaf1fb/);
    expect(css).toMatch(/--footline:#8fa8cc/);
    expect(rule(css, '.grid tfoot .tot-l')).toMatch(/font-size:16px;font-weight:800/);
    expect(rule(css, '.grid tfoot .tot-n')).toMatch(/font-size:22px;font-weight:800/);
    expect(ts).toMatch(/footTotals\(draft\)/);
  });
  it('行の高さ: 背の高い窓は 62px（1366×768 は 44 のまま）', () => {
    expect(css).toMatch(/@media \(min-height:\d+px\)\{\s*:root\{--row:62px\}/);
  });
  it('背の低い窓（1366×768・Windows で表 239px）でも合計行は隠さない：行は表の中で流れ、合計は下に貼り付いたまま', () => {
    const low = css.slice(css.indexOf('@media (max-height:780px){'));
    const block = low.slice(0, low.indexOf('\n}\n'));
    expect(block).not.toMatch(/tfoot\{display:none\}/);
    expect(css).not.toMatch(/\.grid tfoot\{display:none\}/);
    // 打っている行が貼り付いた見出し・合計の下に潜らない（焦点で流れる時の余白）
    expect(rule(css, '.grid-wrap')).toMatch(/scroll-padding:34px 0 var\(--row\)/);
  });
  it('合計行の数字は伝票に入る行だけ（空行・単価なしは数えない）', () => {
    const d = { ...newDraft('t'), slipType: 'PURCHASE' as const, lines: [
      { ...emptyLine(), productName: '鉄', gross: 1200, tare: 200, unitPrice: 50 },
      { ...emptyLine(), productName: '銅', gross: 30, tare: 0, unitPrice: 0 },
      emptyLine(),
    ] };
    expect(footTotals(d)).toEqual({ gross: 1200, net: 1000, amount: 50000 });
  });
});

describe('合計・保存＝Web（草稿 ⑧⑨）', () => {
  it('税抜・税は 22/800、お渡しは最大 72px で右の列の幅に収める', () => {
    expect(rule(css, '.sum-row b')).toMatch(/font-size:22px/);
    expect(rule(css, '.sum-row b')).toMatch(/font-weight:800/);
    expect(rule(css, '\n.totals')).toMatch(/container-type:inline-size/);
    expect(rule(css, '.cash b')).toMatch(/font-size:min\(72px,/);
  });
  it('保存して印刷: #245bca・高さ 68・20px・hover #194baf', () => {
    const s = rule(css, '#b-save');
    expect(s).toMatch(/background:#245bca/);
    expect(s).toMatch(/min-height:68px/);
    expect(s).toMatch(/font-size:20px/);
    expect(rule(css, '#b-save:hover:not(:disabled)')).toMatch(/background:#194baf/);
  });
});

describe('大秤＝Web（大王「照 Web」: 数字そのものが状態の色・読み窓 122px）', () => {
  it('状態の色: 安定 #3fe08e・動いている #ffb224・入れた #f3f6fa・降りた #5cb1ff', () => {
    expect(meter).toMatch(/--m-t-ready:#3fe08e/);
    expect(meter).toMatch(/--m-t-moving:#ffb224/);
    expect(meter).toMatch(/--m-t-taken:#f3f6fa/);
    expect(meter).toMatch(/--m-t-left:#5cb1ff/);
    expect(meter).toMatch(/\.meter:is\(\[data-kind="ready"\],\s*\[data-kind="taking"\]\)\{--tone:var\(--m-t-ready\)\}/);
    expect(meter).toMatch(/\.meter:is\(\[data-kind="moving"\],\s*\[data-kind="reserved"\],\s*\[data-kind="stepUnset"\]\)\{--tone:var\(--m-t-moving\)\}/);
    expect(meter).toMatch(/\.meter\[data-kind="taken"\]\{--tone:var\(--m-t-taken\)/);
    expect(meter).toMatch(/\.meter\[data-kind="justLeft"\]\{--tone:var\(--m-t-left\)\}/);
  });
  it('数字は --tone の色（白のままにしない）・92px/800・単位 24px', () => {
    expect(rule(meter, '.meter .sc-v b')).toMatch(/color:var\(--tone\)/);
    expect(rule(css, ".sc-v b")).toMatch(/font-size:min\(var\(--sc-max,92px\)/);
    expect(rule(css, '.sc-v b')).toMatch(/font-weight:800/);
    expect(rule(css, '.sc-v i')).toMatch(/font-size:24px/);
  });
  it('読み窓: 122px・地は tone 7%・内側の影', () => {
    const w = rule(css, '.scale .sc-v');
    expect(w).toMatch(/height:122px/);
    expect(w).toMatch(/background:color-mix\(in srgb,var\(--tone\) 7%,var\(--scale-meter-window\)\)/);
    expect(w).toMatch(/box-shadow:inset 0 2px 12px/);
  });
  it('頭に 4px の状態色の帯。細い帯（秤が読めない 40px）は今のまま', () => {
    expect(rule(meter, '.meter::after')).toMatch(/height:4px/);
    expect(css).toMatch(/\.scale\[data-kind="netDown"\],\.scale\[data-kind="scaleDown"\]\{[^}]*height:40px/);
  });
});
