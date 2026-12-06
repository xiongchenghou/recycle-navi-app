// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { useSurnameSuggest } from './useSurnameSuggest';
import { __resetFullSurnameDictForTest } from '../utils/surnameFullDict';

const FIXTURE = ['# header', 'dubianzi\t渡辺子\tわたなべこ'].join('\n');

vi.mock('../data/surnameDict.txt?raw', () => ({ default: FIXTURE }));

const kanjiOf = (xs: ReturnType<typeof useSurnameSuggest>) => xs.map((x) => x.kanji);

describe('useSurnameSuggest', () => {
  afterEach(async () => {
    // Vitest の globals は無効なので RTL の自動 cleanup に頼らない。
    // 先に購読を外し、tier0 だけを調べたテストでも辞書 import を次のケースへ持ち越さない。
    cleanup();
    await act(async () => {
      await vi.dynamicImportSettled();
    });
  });

  beforeEach(() => {
    expect(document.body.childElementCount).toBe(0);
    __resetFullSurnameDictForTest();
    vi.clearAllMocks();
  });

  it('日本語入力では全量辞書を読みに行かない', async () => {
    const { result, rerender } = renderHook(({ input }) => useSurnameSuggest(input), {
      initialProps: { input: '田中' },
    });
    expect(result.current).toEqual([]);
    rerender({ input: '田中太' });
    // 少し待っても状態が変わらないこと(=読み込みが走っていないこと)を確認
    await new Promise((r) => setTimeout(r, 20));
    expect(result.current).toEqual([]);
  });

  it('拼音入力なら tier0 が即座に、tier1 は読み込み後に反映される', async () => {
    const { result, rerender } = renderHook(({ input }) => useSurnameSuggest(input), {
      initialProps: { input: 'dubian' },
    });
    // 即座に tier0(渡辺)が出る
    expect(kanjiOf(result.current)).toContain('渡辺');
    // tier1 の辞書はまだ読み込み中のはずなので、この時点では渡辺子は無い
    expect(kanjiOf(result.current)).not.toContain('渡辺子');

    rerender({ input: 'dubian' });
    await waitFor(() => {
      expect(kanjiOf(result.current)).toContain('渡辺子');
    }, { timeout: 5_000 });
  });

  it('読み込み前の結果は tier0(既存200件表)だけの結果と一致する', () => {
    const { result } = renderHook(() => useSurnameSuggest('dubian'));
    // 'dubian' は完全一致のみ(渡部は 'dubu' で 'dubian' の前方一致にはならない)
    expect(kanjiOf(result.current)).toEqual(['渡辺']);
  });
});
