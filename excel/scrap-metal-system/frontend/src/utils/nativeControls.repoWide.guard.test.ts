import { describe, expect, it } from 'vitest';

/**
 * 全画面に素の原生部品を戻さない番人（②b・大王 11-01「原生下拉＝没用心」・evolve P-14）。
 *
 * <p>`counterAdminNativeControls.guard.test.ts` は受付の管理画面 10 枚だけを見ていた。こちらは frontend/src の全 .tsx を見る。</p>
 * <ul>
 *   <li>原生 `<select>` は `components/ui/SelectField`（中身も onChange もそのまま）か `SelectMenu` へ。部品の中（components/ui）だけが説明で名前を出してよい</li>
 *   <li>checkbox・radio は部品を替えず、`styles/index.css` の 1 か所で全部に同じ見た目を当てる（詳細度 0 の :where）。その規則が消えると全画面が素へ戻る</li>
 * </ul>
 */

const sources = import.meta.glob(['../**/*.tsx', '!../**/*.test.tsx'], { eager: true, query: '?raw', import: 'default' }) as Record<string, string>;
const css = import.meta.glob('../styles/index.css', { eager: true, query: '?raw', import: 'default' }) as Record<string, string>;

const isUiPart = (path: string) => path.startsWith('../components/ui/');

describe('全画面に素の原生部品を戻さない', () => {
  it('走査対象が読めている（陽性対照）', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(300);
    // 部品の説明文には `<select>` が書いてある＝同じ探し方で拾える
    const ui = Object.entries(sources).filter(([p, s]) => isUiPart(p) && /<select[\s>]/.test(s));
    expect(ui.length).toBeGreaterThanOrEqual(1);
    // 置き換え先が実際に使われている
    expect(Object.values(sources).filter(s => s.includes('<SelectField')).length).toBeGreaterThanOrEqual(5);
  });

  it('components/ui の外に原生 <select> が無い', () => {
    const found = Object.entries(sources)
      .filter(([p, s]) => !isUiPart(p) && /<select[\s>]/.test(s))
      .map(([p]) => p);
    expect(found).toEqual([]);
  });

  it('checkbox・radio の見た目の規則が 1 か所に在る（消すと全画面が素へ戻る）', () => {
    const text = Object.values(css)[0] ?? '';
    expect(text.length).toBeGreaterThan(10_000);
    const rule = text.match(/:where\(input\[type="checkbox"\], input\[type="radio"\]\) \{([^}]*)\}/);
    expect(rule, 'checkbox・radio の基本の規則').not.toBeNull();
    expect(rule![1]).toMatch(/(^|\s)appearance: none;/);
    expect(text).toMatch(/:where\(input\[type="checkbox"\]\):checked \{[^}]*background-color: #0071e3;/);
    const radio = text.match(/\n:where\(input\[type="radio"\]\):checked \{([^}]*)\}/);
    expect(radio, 'radio の選択の規則').not.toBeNull();
    // 圓点は background-image で描く。box-shadow で描くと開単頁の `.entry-form input:focus { box-shadow: none }` が
    // 選んだ直後の圓点を消す（Codex #1671 指摘）。深色も同じ
    expect(radio![1]).toMatch(/background-image: radial-gradient\([^)]*#0071e3/);
    expect(radio![1]).not.toMatch(/box-shadow/);
    expect(text).toMatch(/\.dark :where\(input\[type="radio"\]\):checked \{[^}]*background-image: radial-gradient/);
    expect(text).not.toMatch(/:where\(input\[type="radio"\]\):checked \{[^}]*box-shadow/);
  });

  it('紙（.slip-paper）の透明化は checkbox・radio に当てない（当てると選んだ勾が消える）', () => {
    const text = Object.values(css)[0] ?? '';
    const block = text.match(/\n(\.slip-paper input[^{]*)\{[^}]*background-color: transparent !important;/);
    expect(block, '紙の入力欄を透明にする規則').not.toBeNull();
    expect(block![1]).toContain('.slip-paper input:not([type="checkbox"]):not([type="radio"])');
    expect(text).not.toMatch(/\n\.slip-paper input,/);
  });
});
