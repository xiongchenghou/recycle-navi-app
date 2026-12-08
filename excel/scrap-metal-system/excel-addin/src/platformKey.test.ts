import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isMacLike, modLabel } from './platformKey';

/** 統括窗 11-18: 札は Mac なら ⌘P、Windows なら Ctrl+P。キーはどちらでも効く */
describe('修飾キーの札', () => {
  it('Mac 系', () => {
    expect(isMacLike('MacIntel')).toBe(true);
    expect(isMacLike('iPad')).toBe(true);
    expect(modLabel('P', 'MacIntel')).toBe('⌘P');
  });
  it('Windows ほか', () => {
    expect(isMacLike('Win32')).toBe(false);
    expect(modLabel('P', 'Win32')).toBe('Ctrl+P');
    expect(modLabel('P', '')).toBe('Ctrl+P');
  });

  const src = (f: string) => readFileSync(resolve(__dirname, f), 'utf8');
  it('画面と文言に ⌘ を直に書かない（札は modLabel / data-mod で付ける）', () => {
    for (const f of ['../dialog.html', '../taskpane.html', 'dialog.ts', 'main.ts']) {
      expect(src(f).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''), f).not.toMatch(/⌘/);
    }
  });
  it('両方の画面が起動時に札を差し替える', () => {
    for (const f of ['dialog.ts']) expect(src(f), f).toMatch(/applyModLabels\(/);
  });
  it('キーは ⌘ でも Ctrl でも効く', () => {
    for (const f of ['dialog.ts']) expect(src(f), f).toMatch(/\(e\.metaKey \|\| e\.ctrlKey\) && e\.key\.toLowerCase\(\) === 'p'/);
  });
});
