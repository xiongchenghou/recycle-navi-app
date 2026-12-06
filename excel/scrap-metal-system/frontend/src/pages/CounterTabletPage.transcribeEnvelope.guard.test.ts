import { describe, expect, it } from 'vitest';

const sources = import.meta.glob('./CounterTabletPage.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const page = Object.values(sources)[0] ?? '';

/**
 * 🔴 iPad が後端へ送る申告の包みは、転記の版（operatorTranscriptionVersion）を必ず載せる。
 * 載せないと後端は「転記より前の画面から来た物」と見分けられず、客が見ていない古い申告で転記を上書きできてしまう
 * （または、載せない iPad の確認・署名がすべて 409 になる）。送り口 3 本（自動保存・次へ・署名）が同じ包みを使う。
 */
describe('iPad の申告の包みは転記の版を運ぶ', () => {
  it('母数: 画面のソースを読めている', () => {
    expect(page.length).toBeGreaterThan(10_000);
    expect(page).toContain('declarationEnvelope');
  });

  it('包みの定義が operatorTranscriptionVersion を display から運ぶ', () => {
    const definition = page.split('\n').find((line) => line.includes('const declarationEnvelope = useCallback'));
    expect(definition, '包みの定義行').toBeTruthy();
    expect(definition).toContain('operatorTranscriptionVersion: display.operatorTranscriptionVersion');
  });

  it('送り口は包みを通す（生の declared を直接送る行が増えていない）', () => {
    const viaEnvelope = (page.match(/declarationEnvelope\(/g) ?? []).length;
    expect(viaEnvelope).toBeGreaterThanOrEqual(5);
  });
});
