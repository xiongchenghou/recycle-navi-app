import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/* B0（統括 11-18 承認の棚卸し §6）: 加载项の地・字・線・意味色は Web が正本。
   地・字・線は styles/tokens.css（#1739 で index.css から移った）、意味色 .accent-* は styles/index.css。
   値を写さず、ここで両方を直接読んで比べる（Web が変えたらここが赤くなる）。
   配色宪法 §五 の既定例外（取引区分の塗り --fillbuy/--fillsale、印刷結果の色）は対象外。 */
const web = readFileSync(resolve(__dirname, '../../frontend/src/styles/index.css'), 'utf8');
const webTk = readFileSync(resolve(__dirname, '../../frontend/src/styles/tokens.css'), 'utf8');
const tk = readFileSync(resolve(__dirname, 'tokens.css'), 'utf8');

const hex = (r: number, g: number, b: number) => '#' + [r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('');
function block(src: string, head: RegExp): string {
  const m = head.exec(src);
  if (!m) throw new Error('block not found: ' + head);
  const open = src.indexOf('{', m.index + m[0].length - 1);
  let d = 1, j = open + 1;
  while (d && j < src.length) { if (src[j] === '{') d++; else if (src[j] === '}') d--; j++; }
  return src.slice(open + 1, j - 1);
}
function webVar(b: string, name: string): string {
  const m = new RegExp(`--${name}:\\s*(\\d+) (\\d+) (\\d+);`).exec(b);
  if (!m) throw new Error('web var missing: ' + name);
  return hex(+m[1], +m[2], +m[3]);
}
function webAccent(name: string, dark: boolean): string {
  const m = new RegExp(`^${dark ? '\\.dark ' : ''}\\.accent-${name}\\s*\\{\\s*color:\\s*(#[0-9a-f]{6});`, 'm').exec(web);
  if (!m) throw new Error('web accent missing: ' + name);
  return m[1];
}
function ourVar(b: string, name: string): string {
  const m = new RegExp(`--${name}:(#[0-9a-f]{6})`).exec(b);
  if (!m) throw new Error('token missing: ' + name);
  return m[1];
}

const webLight = block(webTk, /^:root\s*\{/m);
const webDark = block(webTk, /^\.dark\s*\{/m);
const ourLight = block(tk, /^:root\{/m);
const ourDark = block(block(tk, /^@media \(prefers-color-scheme:dark\)\{/m), /:root\{/);

const NEUTRAL: Array<[string, string]> = [
  ['bg', 'layout-bg'], ['card', 'card-bg'], ['fg', 'text-primary'], ['muted', 'text-secondary'],
  ['faint', 'text-tertiary'], ['line', 'input-border'], ['soft', 'border-color'],
];
const ACCENT: Array<[string, string]> = [['link', 'blue'], ['bad', 'red'], ['warn', 'amber'], ['buy', 'green'], ['cash', 'green']];

describe('tokens.css は Web の tokens.css・index.css と同じ値（B0）', () => {
  for (const [ours, theirs] of NEUTRAL) {
    it(`--${ours} = Web --${theirs}（明・暗）`, () => {
      expect(ourVar(ourLight, ours)).toBe(webVar(webLight, theirs));
      expect(ourVar(ourDark, ours)).toBe(webVar(webDark, theirs));
    });
  }
  for (const [ours, theirs] of ACCENT) {
    it(`--${ours} = Web .accent-${theirs} の字色（明・暗）`, () => {
      expect(ourVar(ourLight, ours)).toBe(webAccent(theirs, false));
      expect(ourVar(ourDark, ours)).toBe(webAccent(theirs, true));
    });
  }
  it('冒頭の注釈は Web の正本の場所（styles/tokens.css）を言う（「同じ値」と嘘を書かない）', () => {
    expect(tk.split('\n')[0]).toMatch(/styles\/tokens\.css/);
  });
});
