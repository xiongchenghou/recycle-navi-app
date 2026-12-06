// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, screen, fireEvent } from '@testing-library/react';
import SurnameSuggestPopover from './SurnameSuggestPopover';
import { useLayoutStore } from '../stores/useLayoutStore';

afterEach(cleanup);
beforeEach(() => useLayoutStore.setState({ locale: 'ja-JP' }));

const HIT = { kanji: '四本松', kana: 'しほんまつ', pinyin: 'sibensong' };

describe('SurnameSuggestPopover', () => {
  it('候補が0件なら何も描画しない', () => {
    const { container } = render(<SurnameSuggestPopover hits={[]} onPick={vi.fn()} />);
    expect(container.firstChild).toBeNull();
  });

  it('候補があれば漢字・かな・拼音の3段が出る', () => {
    render(<SurnameSuggestPopover hits={[HIT]} onPick={vi.fn()} />);
    expect(screen.getByText('四本松')).toBeTruthy();
    expect(screen.getByText('しほんまつ')).toBeTruthy();
    expect(screen.getByText('sibensong')).toBeTruthy();
  });

  it('行を押すと onPick に漢字とかなが渡る', () => {
    const onPick = vi.fn();
    render(<SurnameSuggestPopover hits={[HIT]} onPick={onPick} />);
    fireEvent.click(screen.getByRole('button', { name: /四本松/ }));
    expect(onPick).toHaveBeenCalledWith('四本松', 'しほんまつ');
  });

  it('候補は鍵盤で選べる本物のボタンとして公開する', () => {
    const onPick = vi.fn();
    render(<SurnameSuggestPopover hits={[HIT]} onPick={onPick} />);
    const option = screen.getByRole('button', { name: /四本松/ });
    option.focus();
    fireEvent.keyDown(option, { key: 'Enter' });
    fireEvent.click(option);
    expect(onPick).toHaveBeenCalledWith('四本松', 'しほんまつ');
  });

  it('複数候補を出せる', () => {
    const hit2 = { kanji: '渡辺', kana: 'わたなべ', pinyin: 'dubian' };
    render(<SurnameSuggestPopover hits={[HIT, hit2]} onPick={vi.fn()} />);
    expect(screen.getByText('四本松')).toBeTruthy();
    expect(screen.getByText('渡辺')).toBeTruthy();
  });

  it.each([
    ['zh-CN', '可用拼音输入'],
    ['en-US', 'Type pinyin'],
  ] as const)('%s では案内だけを翻訳し、候補の顧客データは変えない', (locale, hint) => {
    useLayoutStore.setState({ locale });
    render(<SurnameSuggestPopover hits={[HIT]} onPick={vi.fn()} />);
    expect(screen.getByText(new RegExp(hint))).toBeTruthy();
    expect(screen.getByText('四本松')).toBeTruthy();
    expect(screen.getByText('しほんまつ')).toBeTruthy();
    expect(screen.getByText('sibensong')).toBeTruthy();
  });
});
