import { describe, expect, it } from 'vitest';

/**
 * 開単軌跡の節目は「脇役の 1 行」だけ。数が増えるほど業務の流れに記録が染み込むので、上限を機械で持つ（spec §9）。
 * 母数（読めた長さ）を先に断言する —— glob が空振りすると以降の断言が全部空転して緑になる。
 */
const files = import.meta.glob('./SlipForm.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const source = Object.values(files)[0] ?? '';

describe('SlipForm の開単軌跡の呼び出し点', () => {
  it('母数: SlipForm.tsx を読めている', () => {
    expect(Object.keys(files)).toHaveLength(1);
    expect(source.length).toBeGreaterThan(100000);
  });

  it('milestone の呼び出しは 7 以上 10 以下（getPcTrace(鍵)?.milestone( の 1 行形）', () => {
    const n = (source.match(/getPcTrace\([A-Za-z.]+\)\?\.milestone\(/g) ?? []).length;
    expect(n).toBeGreaterThanOrEqual(7);
    expect(n).toBeLessThanOrEqual(10);
  });

  it('getPcTrace は await しない・値を判断に使わない（可空呼び出しのみ）', () => {
    expect(source).not.toMatch(/await\s+getPcTrace\(/);
    expect(source).not.toMatch(/(if|&&|\|\||\?)\s*\(?\s*getPcTrace\([^)]*\)\s*[!=)?&|]/);
  });

  it('🔴 鍵なしの getPcTrace() を呼ばない —— 非同期の結果がその時いま見えている別タブの軌跡へ載る（PR #1044 査読）', () => {
    const all = (source.match(/getPcTrace\(/g) ?? []).length;
    expect(all).toBeGreaterThanOrEqual(10);
    expect(source).not.toMatch(/getPcTrace\(\)/);
  });

  it('OCR の値は渡さない: markOcrFilled には文字列リテラルの欄名だけ', () => {
    const calls = source.match(/markOcrFilled\([^)]*\)/g) ?? [];
    expect(calls.length).toBeGreaterThanOrEqual(3);
    for (const c of calls) expect(c).toMatch(/^markOcrFilled\('[A-Za-z]+'\)$/);
  });

  it('選んで入った欄の印（markFilled）も値を渡さない: 欄名は文字列リテラル・出どころは PICKED・meta は行番号だけ', () => {
    const calls = source.match(/markFilled\([^)]*\)/g) ?? [];
    expect(calls).toHaveLength(2);
    for (const c of calls) expect(c).toMatch(/^markFilled\('[A-Za-z]+', 'PICKED'(, \{ row: [A-Za-z]+ \})?\)$/);
    // 客と品名の節目の直後に 1 行ずつ（どちらかが消えたら PICKED が数えられなくなる）
    expect(source).toMatch(/milestone\('CUSTOMER_PICKED'[^\n]*\n[^\n]*markFilled\('customerName', 'PICKED'\)/);
    expect(source).toMatch(/milestone\('PRODUCT_PICKED'[^\n]*\n[^\n]*markFilled\('productName', 'PICKED', \{ row: targetIdx \}\)/);
  });

  it('車号・客名の欄は記録の名前（data-trace-field）を持ち、明細の data-entry-field は持たない（Enter 送り・焦点の復元に混ぜない）', () => {
    expect(source).toMatch(/data-trace-field="plateNo"\s+data-tour="plate-no"/);
    expect(source).toMatch(/data-trace-field="customerName"\s+data-tour="customer-name"/);
    expect(source).not.toMatch(/data-entry-field="(plateNo|customerName)"/);
  });
});

