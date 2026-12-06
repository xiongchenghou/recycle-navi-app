import { describe, expect, it } from 'vitest';
import source from './SlipForm.tsx?raw';

describe('Ctrl+Shift+⌫ の押し続け', () => {
  it('🔴 リピートではクリアしない（取り消しの提示が積み上がる）。キー自体は押さえる', () => {
    expect(source.length).toBeGreaterThan(100_000);
    expect(source).toContain('if (isClearShortcut(e)) { e.preventDefault(); if (!e.repeat) handleReset(); }');
  });
});
