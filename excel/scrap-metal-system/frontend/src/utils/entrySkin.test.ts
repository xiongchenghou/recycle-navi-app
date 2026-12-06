import { describe, expect, it } from 'vitest';
import { DEFAULT_ENTRY_SKIN, ENTRY_SKINS, entrySkinAttr, nextEntrySkin, sanitizeEntrySkin } from './entrySkin';

describe('開単頁左側の見た目（皮肤・大王 2026-11-19 問答卡）', () => {
  it('既定は元のまま・選べるのは 5 つ（元のまま＋1/6/7/9 番）', () => {
    expect(DEFAULT_ENTRY_SKIN).toBe('classic');
    expect([...ENTRY_SKINS]).toEqual(['classic', 'v1', 'v6', 'v7', 'v9']);
  });
  it('後端の値が壊れていても・無くても・知らない名前でも元のままへ落ちる', () => {
    for (const s of ['v1', 'v6', 'v7', 'v9', 'classic'] as const) expect(sanitizeEntrySkin({ skin: s })).toBe(s);
    for (const raw of [null, undefined, {}, { skin: 'v3' }, { skin: 'V6' }, { skin: 6 }, 'v6', [], { layout: 'rail' }]) {
      expect(sanitizeEntrySkin(raw)).toBe('classic');
    }
  });
  it('快捷键は 5 つを順に回り、元のままへ戻る', () => {
    const seen: string[] = [];
    let s = DEFAULT_ENTRY_SKIN;
    for (let i = 0; i < 5; i++) { s = nextEntrySkin(s); seen.push(s); }
    expect(seen).toEqual(['v1', 'v6', 'v7', 'v9', 'classic']);
  });
  it('元のままは data-entry-skin を付けない（付けなければ皮肤の CSS は 1 行も当たらない）', () => {
    expect(entrySkinAttr('classic')).toBeUndefined();
    expect(entrySkinAttr('v6')).toBe('v6');
  });
});
