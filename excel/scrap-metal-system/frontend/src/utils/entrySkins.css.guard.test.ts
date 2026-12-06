import { describe, expect, it } from 'vitest';
import { ENTRY_SKINS } from './entrySkin';

/**
 * 開単頁左側の見た目 4 種（styles/entry-skins.css・大王 2026-11-19）の番人。
 * 約束は 3 つ ——
 *  ① 元のまま（属性なし）には 1 つも当たらない ＝ 全部の選択子が根の `[data-entry-skin…]` から始まる
 *  ② 手機（<768px）には当てない ＝ 規則は全部 `@media (min-width: 768px)` の中
 *  ③ 色・線・字だけ ＝ 幅・高さ・余白・並び・位置を替える宣言を置かない（::before / ::after の飾りだけは例外）
 * さらに、CSS が名指ししている class が<b>画面の側から消えたら</b>（改名）黙って効かなくなるので、全部が今も描画コードに在ることを数える。
 */

const css = (import.meta.glob('../styles/entry-skins.css', { eager: true, query: '?raw', import: 'default' }) as Record<string, string>)['../styles/entry-skins.css'] ?? '';
const tsx = import.meta.glob('../{components,pages}/**/*.tsx', { eager: true, query: '?raw', import: 'default' }) as Record<string, string>;
const slipForm = Object.entries(tsx).find(([k]) => k.endsWith('/components/SlipForm.tsx'))?.[1] ?? '';

const body = css.replace(/\/\*[\s\S]*?\*\//g, '');

/** `@media (min-width: 768px) { … }` の中身と、その外側 */
function splitMedia(src: string): { inner: string; outside: string } {
  const head = '@media (min-width: 768px) {';
  const at = src.indexOf(head);
  if (at < 0) return { inner: '', outside: src };
  let depth = 0;
  for (let i = at + head.length - 1; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return { inner: src.slice(at + head.length, i), outside: src.slice(0, at) + src.slice(i + 1) }; }
  }
  return { inner: '', outside: src };
}

/** 規則を { 選択子, 宣言 } へ（入れ子なしの平らな CSS 前提） */
function rules(src: string): { selector: string; decls: string }[] {
  const out: { selector: string; decls: string }[] = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) out.push({ selector: m[1].trim(), decls: m[2] });
  return out;
}

/** 選択子の並び（a, b）を最上位の「,」で割る（:is(…) の中の「,」は割らない） */
function splitSelectors(sel: string): string[] {
  const parts: string[] = [];
  let depth = 0, cur = '';
  for (const ch of sel) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { parts.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

const { inner, outside } = splitMedia(body);
const all = rules(inner);
const ROOT = /^(\.dark )?\.entry-form(\.entry-form--(compact|rail))+\[data-entry-skin(='(v1|v6|v7|v9)')?\](?=[\s.:]|$)/;
const LAYOUT = /(^|;)\s*(width|min-width|max-width|height|min-height|max-height|inset|top|right|bottom|left|margin[\w-]*|padding[\w-]*|display|position|flex[\w-]*|gap|row-gap|column-gap|grid[\w-]*|order|float|border(-top|-right|-bottom|-left)?(-width)?|border-(top|right|bottom|left)-style|border-style|line-height|transform|translate|scale|zoom|overflow[\w-]*|visibility(?!: hidden))\s*:/;

describe('開単の見た目 4 種の CSS（entry-skins.css）', () => {
  it('母数: CSS が読めていて、規則が十分ある（空振りで緑にしない）', () => {
    expect(css.length).toBeGreaterThan(4000);
    expect(all.length).toBeGreaterThan(60);
    expect(Object.keys(tsx).length).toBeGreaterThan(100);
    expect(slipForm.length).toBeGreaterThan(10000);
  });

  it('全部の規則が @media (min-width: 768px) の中（手機には当てない）', () => {
    expect(outside.trim()).toBe('');
    expect(inner.match(/@media/g)).toBeNull();
  });

  it('全部の選択子が根の [data-entry-skin] から始まる（元のままには 1 つも当たらない）', () => {
    const bad = all.flatMap(r => splitSelectors(r.selector)).filter(s => !ROOT.test(s));
    expect(bad).toEqual([]);
  });

  it('4 種とも規則を持ち、知らない名前の皮肤を書いていない', () => {
    const named = new Set([...inner.matchAll(/\[data-entry-skin='([^']+)'\]/g)].map(m => m[1]));
    expect([...named].sort()).toEqual(ENTRY_SKINS.filter(s => s !== 'classic').sort());
  });

  it('色・線・字だけ: 幅・高さ・余白・位置・並びを替える宣言が無い（飾りの ::before / ::after だけ例外）', () => {
    const bad = all
      .filter(r => !splitSelectors(r.selector).every(s => /::(before|after)$/.test(s)))
      .flatMap(r => r.decls.split(';').filter(d => LAYOUT.test(';' + d)).map(d => `${r.selector} → ${d.trim()}`));
    expect(bad).toEqual([]);
  });

  it('去噪は visibility:hidden だけで隠す（場所を残す＝次の行になった時に何も動かない・裁定 111）', () => {
    expect(inner).not.toMatch(/display:\s*none/);
    expect(inner).toMatch(/tr\[data-row-idle\][^{]*\{\s*visibility: hidden/);
  });

  it('CSS が名指しする class が全部、今も描画コードに在る（改名で黙って効かなくならない）', () => {
    const classes = [...new Set([...inner.matchAll(/\.([a-z][\w-]*)/g)].map(m => m[1]))]
      .filter(c => !['dark', 'entry-form', 'entry-form--compact', 'entry-form--rail'].includes(c));
    expect(classes.length).toBeGreaterThan(20);
    const src = Object.values(tsx).join('\n');
    const missing = classes.filter(c => !src.includes(c));
    expect(missing).toEqual([]);
  });

  it('SlipForm が根に data-entry-skin・空き行に data-row-idle を付けている', () => {
    expect(slipForm).toContain('data-entry-skin={entrySkinAttr(entrySkin)}');
    expect(slipForm).toMatch(/data-row-idle=\{!active \? 'true' : undefined\}/);
    expect(slipForm).toContain("import '../styles/entry-skins.css'");
  });
});
