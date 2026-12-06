// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import AreaPicker from './AreaPicker';
import { setLocale } from '../i18n/useI18n';

/**
 * 「都道府県も市・区も、特別に選びやすく」（大王 2026-09-16）。
 *   - 1 つの入力欄に「平塚」と打てば「神奈川県 平塚市」が出て、押せば選ばれる
 *   - よく使う地域は chips で 1 押し（端末に覚える）
 *   - 打たなくても 都道府県（地方ごと）→ 市区町村（政令市は 市 と 区）で辿れる
 */
beforeEach(() => {
  setLocale('ja-JP');
  window.localStorage.clear();
});
afterEach(() => cleanup());

describe('AreaPicker', () => {
  it('何も選んでいなければ「すべて」。打てば候補が出て、押すと 5 桁の code で onChange', () => {
    const onChange = vi.fn();
    render(<AreaPicker value="" onChange={onChange} />);

    expect(screen.getByText('すべて')).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText(/都道府県・市・区の名前/), { target: { value: '平塚' } });
    fireEvent.click(screen.getByRole('option', { name: /神奈川県 平塚市/ }));
    expect(onChange).toHaveBeenCalledWith('14203');
  });

  it('選択中は「神奈川県 平塚市」と表示し、「地域をはずす」で空に戻す', () => {
    const onChange = vi.fn();
    render(<AreaPicker value="14203" onChange={onChange} />);

    expect(screen.getByText(/神奈川県 平塚市/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '地域をはずす' }));
    expect(onChange).toHaveBeenCalledWith('');
  });

  it('選んだ地域は「よく使う」に残り、次からは 1 押し（端末の localStorage）', () => {
    const onChange = vi.fn();
    const { unmount } = render(<AreaPicker value="" onChange={onChange} />);
    fireEvent.change(screen.getByPlaceholderText(/都道府県・市・区の名前/), { target: { value: 'ひらつか' } });
    fireEvent.click(screen.getByRole('option', { name: /平塚市/ }));
    unmount();

    render(<AreaPicker value="" onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: '平塚市' }));
    expect(onChange).toHaveBeenLastCalledWith('14203');
  });

  it('打たずに辿る: 都道府県から選ぶ → 神奈川県 → 平塚市', () => {
    const onChange = vi.fn();
    render(<AreaPicker value="" onChange={onChange} />);

    fireEvent.click(screen.getByRole('button', { name: /都道府県から選ぶ/ }));
    fireEvent.click(screen.getByRole('button', { name: '神奈川県' }));
    fireEvent.click(screen.getByRole('button', { name: '平塚市' }));
    expect(onChange).toHaveBeenCalledWith('14203');
  });

  it('政令指定都市は 市 全体でも 区 でも選べる（横浜市 → 横浜市西区）', () => {
    const onChange = vi.fn();
    render(<AreaPicker value="" onChange={onChange} />);

    fireEvent.click(screen.getByRole('button', { name: /都道府県から選ぶ/ }));
    fireEvent.click(screen.getByRole('button', { name: '神奈川県' }));
    fireEvent.click(screen.getByRole('button', { name: '横浜市 ▾' })); // 市（区あり）は ▾ 付き。区や chips の「横浜市西区」と混ざらない
    // 市を押すと区の一覧と「横浜市 全体」が出る
    fireEvent.click(screen.getByRole('button', { name: '横浜市西区' }));
    expect(onChange).toHaveBeenCalledWith('14103');

    // 選ぶと畳まれる。もう一度辿って「市 全体」
    fireEvent.click(screen.getByRole('button', { name: /都道府県から選ぶ/ }));
    fireEvent.click(screen.getByRole('button', { name: '神奈川県' }));
    fireEvent.click(screen.getByRole('button', { name: '横浜市 ▾' })); // 市（区あり）は ▾ 付き。区や chips の「横浜市西区」と混ざらない
    fireEvent.click(screen.getByRole('button', { name: '横浜市 全体' }));
    expect(onChange).toHaveBeenLastCalledWith('14100');
  });

  it('都道府県だけ選ぶ: 神奈川県 → 「神奈川県 全体」で 2 桁', () => {
    const onChange = vi.fn();
    render(<AreaPicker value="" onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: /都道府県から選ぶ/ }));
    fireEvent.click(screen.getByRole('button', { name: '神奈川県' }));
    fireEvent.click(screen.getByRole('button', { name: '神奈川県 全体' }));
    expect(onChange).toHaveBeenCalledWith('14');
  });
});
