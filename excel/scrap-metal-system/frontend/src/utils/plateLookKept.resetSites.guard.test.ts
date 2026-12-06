import { describe, expect, it } from 'vitest';

/**
 * #1933 A 審 R1: 「クリア」(SlipForm) と「タブリセット」(NewSlip) は同じタブを次の客に使い直す。
 * buildTabResetPatch() を当てる所では、すぐ後で forgetPlateLook(tabId) を呼んで前の車の「看车牌」の答えを捨てる。
 * 画面ごと描く試験が重いので、当てる所を数えて対にする（新しい当て所が増えたらここが赤になる）。
 */
const FILES = import.meta.glob('/src/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

describe('タブを使い直す所は看车牌の答えも捨てる', () => {
  const sites = Object.entries(FILES)
    .filter(([path]) => !/\.test\.tsx?$/.test(path) && !path.endsWith('/utils/slipTabState.ts') && !path.endsWith('/utils/slipEditLog.ts'))
    .flatMap(([path, src]) => src.split('\n').flatMap((line, i, lines) =>
      /\(\s*tabId\s*,\s*buildTabResetPatch\(\)\s*\)/.test(line) ? [{ path, near: lines.slice(i, i + 4).join('\n') }] : []));

  it('母数: クリアとタブリセットの 2 か所が見えている', () => {
    expect(Object.keys(FILES).length).toBeGreaterThan(500);
    expect(sites.map((s) => s.path.replace(/^.*\/src\//, '')).sort()).toEqual(['components/SlipForm.tsx', 'pages/NewSlip.tsx']);
  });

  it.each(['components/SlipForm.tsx', 'pages/NewSlip.tsx'])('%s: 当てた直後に forgetPlateLook(tabId)', (file) => {
    const site = sites.find((s) => s.path.endsWith(file));
    expect(site?.near).toMatch(/forgetPlateLook\(tabId\)/);
  });
});
