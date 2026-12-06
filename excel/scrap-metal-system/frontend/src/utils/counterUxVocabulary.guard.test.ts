import { describe, expect, it } from 'vitest';
import { UX_CONTROLS, UX_CONTROL_PREFIXES, UX_PAGES, uxControlName } from './counterUxVocabulary';

/**
 * 平板の画面に `data-testid="counter-…"` を足したのに語彙へ足し忘れると、その釦は黙って数えられない。
 * 受付の画面の源を読み、固定の testid が全部語彙に在ること・動的な testid が束ねる接頭に在ることを見る。
 */
const SOURCES = {
  ...import.meta.glob('/src/components/counter/**/*.tsx', { query: '?raw', import: 'default', eager: true }),
  ...import.meta.glob('/src/pages/CounterTabletPage.tsx', { query: '?raw', import: 'default', eager: true }),
} as Record<string, string>;

const prod = Object.entries(SOURCES).filter(([f]) => !/\.test\.tsx$/.test(f));

function staticIds(): string[] {
  const out = new Set<string>();
  for (const [, src] of prod) {
    for (const m of src.matchAll(/data-testid=["']counter-([a-z0-9_.:-]+)["']/g)) out.add(m[1]);
    for (const m of src.matchAll(/testId=["']counter-([a-z0-9_.:-]+)["']/g)) out.add(m[1]);
  }
  return [...out];
}

function dynamicPrefixes(): string[] {
  const out = new Set<string>();
  for (const [, src] of prod) {
    for (const m of src.matchAll(/[`]counter-([a-z0-9-]+)-\$\{/g)) out.add(m[1]);
  }
  return [...out];
}

describe('counterUxVocabulary（統計の語彙の足し忘れ）', () => {
  it('受付の画面を本当に読めている（母数）', () => {
    expect(prod.length).toBeGreaterThanOrEqual(10);
    expect(staticIds().length).toBeGreaterThanOrEqual(150);
    expect(dynamicPrefixes().length).toBeGreaterThanOrEqual(5);
  });

  it('固定の testid は全部語彙に在る', () => {
    expect(staticIds().filter(id => uxControlName(id) !== id)).toEqual([]);
  });

  it('動的な testid（`counter-xxx-${…}`）は束ねる接頭に在るか、語彙の対象外（device- は PC 側）', () => {
    const prefixes = new Set<string>(UX_CONTROL_PREFIXES);
    // 押す物でない（`<span>` の表示だけ・追跡器は button / role=button しか拾わない）
    const notButtons = new Set(['plate', 'sign-name', 'done-card', 'perk-kanban-video']);  // sign-name: 署名の見本の浮き層（aria-hidden・pointer-events: none）・done-card: 完了の面の札（G4・押せない）・perk-kanban-video: 看板娘の 2・3 本目の <video>（V225・押せない）
    expect(dynamicPrefixes().filter(p => !prefixes.has(p) && !notButtons.has(p) && !p.startsWith('device-'))).toEqual([]);
  });

  it('語彙に数字の値を入れない・重複しない', () => {
    expect(UX_CONTROLS.filter(c => /[0-9]{2,}|-[0-9]$/.test(c))).toEqual([]);
    expect(new Set(UX_CONTROLS).size).toBe(UX_CONTROLS.length);
    expect(new Set(UX_PAGES).size).toBe(UX_PAGES.length);
  });
});
