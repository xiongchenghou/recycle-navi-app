import { describe, expect, it } from 'vitest';
import { cssOnly } from './testing/sourceGuards';
import indexCssSrc from '../styles/index.css?raw';

/*
 * 🔴 開単頁の一屏（総司令 2026-10-10「打印钮必须始终在视口内」）: 顧客欄の下に帯（旧写し・受付の帯など）が出て顧客の区画が
 * 高くなっても、明細の表が自分の中で縮んで送れるようにし、下の合計・「印刷・出納帳へ記入」を画面の外へ押し出さない。
 *
 * 実測（本機・生産副本・1920×945・明細 7 行・日本語・顧客名の欄 462px）: 旧写しの帯が 118px になると印刷釦の下端 1006px（画面 945）。
 * 原因は明細の区画の `min-height: min-content` —— 表の中身（7 行の全高）が区画の最小高になり、表が 1px も譲らなかった。
 * 表の容器に `contain: size` を付けると、区画の最小高は表の下限（`.entry-form__table-scroll` の min-height）までになる。
 * 余りのある画面の配置は 1px も変わらない（表は flex で伸びる）。
 * 🔴 下限は 148px（見出し 43 ＋ 2 行半）。312px／秤台条 ON 240・224px だった版は、低い画面で足りない分を頁ごとの送りに倒した
 * （1440×789＋下の菜单で 51px・1366×768 で 87px）。大王 2026-11-25「允许上下滚动的只有明细部分啊」＝送るのは明細の表だけ。
 *
 * ⚠️ 紙の上の字面の守衛。効いていることの証拠は実ブラウザの寸法（PR に 3 視口の実測）。
 */
const css = cssOnly(indexCssSrc);
/** 同じ条件の @media は何か所かある。明細の区画の規則を持つ塊を取る */
const wideBlock = (() => {
  const head = '@media (min-width: 768px) and (min-height: 650px) {';
  for (let start = css.indexOf(head); start >= 0; start = css.indexOf(head, start + 1)) {
    let depth = 0;
    for (let i = css.indexOf('{', start); i < css.length; i++) {
      if (css[i] === '{') depth++;
      else if (css[i] === '}' && --depth === 0) {
        const block = css.slice(start, i + 1);
        if (block.includes('.slip-section-items')) return block;
        break;
      }
    }
  }
  return '';
})();

describe('明細の表は縮んで送り、合計と印刷釦を押し出さない', () => {
  it('前提: 広い画面の帯（768px 幅・650px 高以上）の規則を取り出せている', () => {
    expect(wideBlock).toContain('.entry-form .slip-section-items');
    expect(wideBlock).toContain('.entry-form__table-scroll');
  });

  it('表の容器は中身の高さを最小高へ持ち込まない（contain: size）', () => {
    const rule = wideBlock.match(/\.entry-form__table-scroll\s*\{[^}]*\}/g) ?? [];
    expect(rule.some(r => /contain:\s*size/.test(r)), rule.join('\n')).toBe(true);
  });

  it('低い画面の帯（767px 高以下・下限 0）では contain を外す —— 残すと上が高い時に表が 0px まで潰れる（1280×720 実測）', () => {
    const head = '@media (min-width: 768px) and (max-height: 767px) {';
    const start = css.indexOf(head);
    expect(start).toBeGreaterThanOrEqual(0);
    const block = css.slice(start, css.indexOf('\n}', start));
    const rule = block.match(/\.entry-form__table-scroll\s*\{[^}]*\}/g) ?? [];
    expect(rule.some(r => /min-height:\s*0/.test(r) && /contain:\s*none/.test(r)), rule.join('\n')).toBe(true);
  });

  it('表の下限は 148px（高くすると、低い画面で足りない分が頁ごとの送りになる）', () => {
    const rule = wideBlock.match(/\.entry-form__table-scroll\s*\{[^}]*\}/g) ?? [];
    expect(rule.some(r => /min-height:\s*148px/.test(r)), rule.join('\n')).toBe(true);
  });

  it('表の下限を 148px より高くする規則がどこにも無い（秤台条 ON・待認の卡片も含む）', () => {
    const floors = [...css.matchAll(/\.entry-form__table-scroll\s*\{[^}]*?min-height:\s*(\d+)(?:px)?/g)].map(m => Number(m[1]));
    expect(floors.length).toBeGreaterThanOrEqual(3); // 母数: 広い帯・767px 高以下・待認の卡片
    expect(floors.filter(n => n > 148)).toEqual([]);
  });
});
