import { describe, expect, it } from 'vitest';
import { jaJP } from './locales/ja-JP';
import { zhCN } from './locales/zh-CN';

/**
 * 二言語の辞書が同じ形をしていること（frontend/ の守衛と同じ考え方、2 言語版）。
 * - キー集合が一致する（片方にだけあるキーは、その言語で英語のキー名が画面に出る）
 * - 中文に仮名が混ざらない（訳し忘れの最も多い形）
 * - 差し込み {name} の集合が一致する（語順は違ってよいが、埋める値の名前は同じ）
 */
describe('i18n 辞書の形', () => {
  it('材料が空でない（検出器が空振りしていないことを先に確かめる）', () => {
    expect(Object.keys(jaJP).length).toBeGreaterThan(40);
  });

  it('ja-JP / zh-CN のキー集合が完全に一致する', () => {
    expect(Object.keys(zhCN).sort()).toEqual(Object.keys(jaJP).sort());
  });

  it('zh-CN の値に仮名が無い（訳し忘れ）。国税庁の免責文は辞書に入れない（日本語原文のまま定数で持つ）', () => {
    for (const [k, v] of Object.entries(zhCN)) {
      // ひらがな U+3041–3096 / カタカナ U+30A1–30FA。中点「・」(30FB) と長音「ー」(30FC) は記号なので除く
      expect(v, k).not.toMatch(/[\u3041-\u3096\u30a1-\u30fa]/);
    }
  });

  /**
   * 🔴 中点「・」(U+30FB)。上の仮名の守衛は<b>わざと中点を範囲から外している</b>ので、
   * 「北海道・东北」のような形は素通りしていた（2026-09-20 に 4 件実在）。
   * 大王の裁定「一屏只用一种语言，中英日绝对不混」は記号にも掛かる。
   * 中文の並列は<b>頓号「、」</b>。ja-JP は対象外（正しい日本語）。
   */
  const NAKAGURO = /\u30fb/;
  const findNakaguro = (table: Record<string, string>): string[] =>
    Object.entries(table)
      .filter(([, v]) => NAKAGURO.test(v))
      .map(([k, v]) => `${k} = ${v}`);

  it('🔴 zh-CN の値に日本語の中点 U+30FB が無い', () => {
    const hits = findNakaguro(zhCN);
    expect(hits, `日本語の中点が残っている:\n${hits.join('\n')}`).toEqual([]);
  });

  it('その検出器は実際に赤くなる（変異 — 本物の表に 1 件混ぜて同じ関数へ通す）', () => {
    expect(Object.keys(zhCN).length).toBeGreaterThan(40); // 母数
    // 2026-09-20 まで実在した値を 1 件だけ戻す
    const hits = findNakaguro({ ...zhCN, 'area.group.hokkaidoTohoku': '北海道・东北' });
    expect(hits).toHaveLength(1);
    expect(hits[0]).toContain('area.group.hokkaidoTohoku');
    // 直した後の値では赤くならない
    expect(NAKAGURO.test('北海道、东北')).toBe(false);
    // ja-JP は対象外 —— 正しい日本語まで赤くしない
    expect(NAKAGURO.test(jaJP['area.group.hokkaidoTohoku'])).toBe(true);
  });

  it('差し込み {name} の集合が両言語で一致する', () => {
    const holes = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const k of Object.keys(jaJP) as (keyof typeof jaJP)[]) {
      expect(holes(zhCN[k]), k).toEqual(holes(jaJP[k]));
    }
  });
});
