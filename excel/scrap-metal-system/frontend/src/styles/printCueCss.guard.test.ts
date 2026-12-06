import { describe, expect, it } from 'vitest';

/**
 * 🔴 「印刷してください」の 1 行（大王 2026-10-13 方案 B）が他の CSS に負けて 12px へ化けないための守衛。
 * print-cue.css は TabBar から<b>先に</b>読まれるので、同じ特異性なら後から読まれる entry-compact.css（12px）・
 * order-entry.css（13px）が勝つ（2026-10-14 A・D 実測で computed 12px）。読み込み順に頼らず、特異性で必ず上回る。
 */
const sheets = import.meta.glob('./*.css', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

type Rule = { file: string; selector: string; body: string };
function rules(): Rule[] {
  const out: Rule[] = [];
  for (const [file, css] of Object.entries(sheets)) {
    const code = css.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of code.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      for (const selector of m[1].split(',')) out.push({ file, selector: selector.trim(), body: m[2] });
    }
  }
  return out;
}
/** クラス・属性・疑似クラスの数（ID はこの画面の CSS に無い）。要素名は数えない —— 同点なら負け側に倒れる */
const specificity = (selector: string) =>
  (selector.match(/\.[\w-]+/g)?.length ?? 0) + (selector.match(/\[[^\]]+\]/g)?.length ?? 0) +
  (selector.match(/(?<!:):(?!:)[\w-]+/g)?.length ?? 0);

describe('印刷の合図の 1 行は 16px で勝つ', () => {
  const all = rules();
  const cue = all.filter(r => r.file.endsWith('print-cue.css') && /entry-form__action-summary\[data-print-cue\]\s*$/.test(r.selector));
  const rivals = all.filter(r => !r.file.endsWith('print-cue.css') && /entry-form__action-summary\s*$/.test(r.selector)
    && /font-size|line-height/.test(r.body));

  it('前提: 両側を本当に拾っている（空の集合に断言を当てない）', () => {
    expect(cue.map(r => r.body)).toEqual([expect.stringContaining('font-size: 16px')]);
    expect(rivals.map(r => r.selector)).toEqual(expect.arrayContaining([
      '.entry-form--compact .entry-form__action-summary', '.entry-form__actions .entry-form__action-summary']));
  });

  it('16px の規則は、字の大きさを決める他のどの規則より特異性が高い', () => {
    const mine = specificity(cue[0].selector);
    for (const r of rivals) expect({ rival: r.selector, wins: mine > specificity(r.selector) }).toEqual({ rival: r.selector, wins: true });
  });
});

describe('印刷の合図の手と輪で開単の表が滾らない（D 目視 2026-10-14）', () => {
  // jsdom には寸法が無いので scrollHeight は量れない。量った結果（clip で 887/887）を出した規則そのものを固定する
  const settlement = rules().filter(r => r.file.endsWith('print-cue.css')
    && /entry-form__settlement\[data-print-cue\]\s*$/.test(r.selector) && !/^\.dark\b/.test(r.selector));

  it('結算条（合図あり）は縦を clip する（hidden は横も切るので手が消える・auto は滾る）', () => {
    expect(settlement.length).toBeGreaterThan(0);
    expect(settlement.some(r => /overflow-y:\s*clip/.test(r.body))).toBe(true);
  });
});

describe('結算条を切っても、中から上へ開く浮層は切らない（A 査読 2026-10-14）', () => {
  const sources = import.meta.glob(['../components/RemarkDropdown.tsx', '../components/**/SlipDeductionChip.tsx'],
    { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

  it('浮層が開いている間は結算条の縦の clip を外す規則がある', () => {
    const lift = rules().filter(r => r.file.endsWith('print-cue.css')
      && /entry-form__settlement\[data-print-cue\]:has\(\[data-settlement-popover\]\)\s*$/.test(r.selector));
    expect(lift.map(r => /overflow-y:\s*visible/.test(r.body))).toEqual([true]);
  });

  it('備考の候補・扣税の理由の浮層（bottom-full）が印 data-settlement-popover を持つ', () => {
    expect(Object.keys(sources)).toHaveLength(2);
    for (const [file, code] of Object.entries(sources)) {
      expect({ file, marked: /data-settlement-popover=""[\s\S]{0,300}bottom-full|bottom-full[\s\S]{0,300}data-settlement-popover=""/.test(code) })
        .toEqual({ file, marked: true });
    }
  });
});

describe('最高指示 111: 合図の 1 行は空でも席を取る', () => {
  it('基の規則に min-height: 18px（line-height と同じ）がある', () => {
    const base = rules().filter(r => r.file.endsWith('index.css') && r.selector === '.entry-form__action-summary' && r.body.includes('flex: 0 0 100%'));
    expect(base).toHaveLength(1);
    expect(base[0].body).toMatch(/min-height:\s*18px/);
  });
});
