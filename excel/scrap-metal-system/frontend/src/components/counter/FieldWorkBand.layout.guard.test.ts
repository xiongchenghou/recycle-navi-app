import { describe, expect, it } from 'vitest';
import css from '../../styles/entry-compact.css?raw';
import lockedCss from '../../styles/locked-customer.css?raw';
import slipFormSrc from '../SlipForm.tsx?raw';

/**
 * 外場の線（FieldWorkBand）と同じ車番の黄帯（FieldSamePlateBand）の置き場所の契約（D 草稿 A・大王 10-22）。
 * 10-18〜21 は車両の組の中にあり、左の列だけ約 100px 伸びて顧客名・OCR が車号とずれた。
 * jsdom は layout しないので、ここは「置き場所と、車号の行に外場専用の規則が無いこと」を守る。実測は PR に残す。
 */
const vehicleGroup = (() => {
  const start = slipFormSrc.indexOf('<div className="entry-form__vehicle-group"');
  const end = slipFormSrc.indexOf('<div className="entry-form__name relative"', start);
  return slipFormSrc.slice(start, end);
})();

describe('外場の線は表単カードの最上段（車号の行に入れない）', () => {
  it('線と黄帯はカードの最初の子（financialChoice・identity より前）に 2 つ並ぶ', () => {
    expect(slipFormSrc).toMatch(/entry-form__customer bg-white[^\n]*>\s*\{\/\*[\s\S]*?\*\/\}\s*\{fieldTopLineShown\(tab\) && \(\s*<div data-field-top[^>]*>\s*<FieldWorkBand tab=\{tab\}[\s\S]*?\/>\s*<FieldSamePlateBand tab=\{tab\} \/>\s*<\/div>\s*\)\}\s*\{tradeStripTop \? null : financialChoice\}/);
  });
  it('線はカードの端から端まで（カードの余白の変数で打ち消す）・中身が無いときは場所を取らない', () => {
    expect(css).toMatch(/\.entry-form--compact \.entry-form__customer \{[^}]*--entry-card-py: 8px; --entry-card-px: 16px;[^}]*padding: var\(--entry-card-py\) var\(--entry-card-px\)/);
    expect(css).toMatch(/\.entry-form__customer > \[data-field-top\] \{[^}]*margin: calc\(-1 \* var\(--entry-card-py[^}]*calc\(-1 \* var\(--entry-card-px/);
    expect(css).toMatch(/\.entry-form__customer > \[data-field-top\]:empty \{ display: none; \}/);
    // 記入済み（印刷済み）のカードは余白が 8px 24px —— 同じ変数で持たないと線が 8px ずつ内側に縮む
    // 名刺の余白は 164px の予算テスト（LockedCustomerParts）が数字で読むので字面のまま。変数はそれと同じ値でなければ線がはみ出す
    const locked = /\.entry-form__customer--locked\.slip-paper \{ --entry-card-py: (\d+)px; --entry-card-px: (\d+)px; padding: (\d+)px (\d+)px; \}/.exec(lockedCss);
    expect(locked).not.toBeNull();
    expect([locked![1], locked![2]]).toEqual([locked![3], locked![4]]);
  });
  it('🔴 車号の行の高さは普通の単と同じ: 車両の組の中に外場の部品が無い', () => {
    expect(vehicleGroup.length).toBeGreaterThan(500);
    expect(vehicleGroup).not.toMatch(/FieldWorkBand|FieldSamePlateBand|fieldWork/);
  });
  it('🔴 印刷済みの外場の単だけ名刺の行を詰める（1920×945・明細 7 行・10-22 本地実測で 24px 切れた）', () => {
    expect(slipFormSrc).toMatch(/\$\{fieldTopLineShown\(tab\) \? 'entry-form__customer--field' : ''\}/);
    const base = Number(/\.entry-form__customer--locked \.entry-form__identity \{[^}]*min-height: (\d+)px/.exec(lockedCss)?.[1]);
    const field = Number(/\.entry-form__customer--locked\.entry-form__customer--field \.entry-form__identity \{ min-height: (\d+)px; \}/.exec(lockedCss)?.[1]);
    expect(base - field).toBeGreaterThanOrEqual(24); // 実測で足りなかった分
    expect(field).toBeGreaterThanOrEqual(112);       // 行で一番高い車号の札を切らない
  });
  it('🔴 車号の行に外場のときだけ効く CSS が無い（組・顧客名の幅は普通の単と同じ規則）', () => {
    expect(css).not.toMatch(/data-field-band/);
    expect(css).not.toMatch(/:has\([^)]*field/);
  });
});
