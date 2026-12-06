// 大秤の色: 既定の白だけは頁の明暗に従う（暗い頁では炭灰・大王 11-22 裁定 312①）。
// 判定は scaleMeterColorVars 1 か所（utils/scaleMeterColor.test.ts が値を固定）だが、計器へ頁の明暗を渡すのは
// ScaleEntryLayer の 1 行だけ。渡し忘れると暗い頁でも白が出る（関数の試験は緑のまま）ので、その配線をここで固定する。
import { describe, expect, it } from 'vitest';
import scaleLayer from './ScaleEntryLayer.tsx?raw';

describe('大秤の計器へ頁の明暗を渡している', () => {
  it('頁の明暗は useLayoutStore の resolvedTheme から取り、scaleMeterColorVars の第 2 引数に渡す', () => {
    expect(scaleLayer.length).toBeGreaterThan(10_000); // 母数: 本物の部品を読めている
    const m = scaleLayer.match(/const (\w+) = useLayoutStore\(s => s\.resolvedTheme\);/);
    expect(m, 'resolvedTheme を読む行').not.toBeNull();
    const themeVar = m![1];
    const calls = [...scaleLayer.matchAll(/scaleMeterColorVars\(([^)]*)\)/g)];
    expect(calls.length).toBe(1); // 計器に色を載せる所は 1 か所だけ
    const args = calls[0][1].split(',').map(a => a.trim());
    expect(args).toEqual(['meterColor', themeVar]);
  });
});
