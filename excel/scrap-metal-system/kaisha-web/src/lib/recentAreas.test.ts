// @vitest-environment jsdom

import { beforeEach, describe, expect, it } from 'vitest';
import { loadLastArea, loadRecentAreas, rememberArea } from './recentAreas';

/**
 * 「第一次は『すべて』、之後は彼女が上次選んだものを覚える」（大王裁定 2026-09-16）+ よく使う地域の chips。
 * 置き場は端末の localStorage（ひかえ と違い、これは端末ごとの手癖なので同期しない）。
 */
beforeEach(() => window.localStorage.clear());

describe('recentAreas', () => {
  it('初回は空。覚えると先頭に来て、同じものは重複しない', () => {
    expect(loadRecentAreas()).toEqual([]);
    rememberArea('14203');
    rememberArea('14');
    rememberArea('14203');
    expect(loadRecentAreas()).toEqual(['14203', '14']);
  });

  it('多くても 6 件（古いものから落ちる）', () => {
    for (const c of ['01', '02', '03', '04', '05', '06', '07']) rememberArea(c);
    expect(loadRecentAreas()).toEqual(['07', '06', '05', '04', '03', '02']);
  });

  it('最後に選んだ地域を覚えている（空を選んだら空を覚える = 「すべて」に戻したことも覚える）', () => {
    expect(loadLastArea()).toBe('');
    rememberArea('14203');
    expect(loadLastArea()).toBe('14203');
    rememberArea('');
    expect(loadLastArea()).toBe('');
    expect(loadRecentAreas()).toEqual(['14203']);
  });

  it('壊れた保存値は空として読む（画面を落とさない）', () => {
    window.localStorage.setItem('kaisha.recentAreas', '{not json');
    window.localStorage.setItem('kaisha.lastArea', '[]');
    expect(loadRecentAreas()).toEqual([]);
    expect(loadLastArea()).toBe('');
  });
});
