import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// 分類番号の常駐鍵盤（裁定 134）は compact（高さ 600〜700）でも横並び。縦積みのままだと DT3 実機（Chrome 1200×600）で
// 英字が数字に・「1 字消す」が英字に重なった（10-26 実測）。short の規則には必ず compact の同じ選択子を並べる
describe('分類番号の鍵盤は低い画面でも重ならない', () => {
  const css = readFileSync(resolve(__dirname, 'field.css'), 'utf8');
  const rules = [...css.matchAll(/^([^{}\n]*\.fm-app\.sht \.fm-op[^{]*)\{/gm)].map((m) => m[1]);
  it('short の .fm-op の規則それぞれに compact の同じ選択子がある', () => {
    expect(rules.length).toBeGreaterThanOrEqual(5); // 母数
    for (const sel of rules) {
      for (const one of sel.split(',').filter((s) => s.includes('.fm-app.sht .fm-op'))) {
        expect(sel).toContain(one.trim().replace('.fm-app.sht', '.fm-app.cmp'));
      }
    }
  });
});
