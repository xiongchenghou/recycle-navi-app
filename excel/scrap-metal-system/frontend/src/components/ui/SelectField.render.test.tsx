// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SelectField, { readOptions } from './SelectField';

afterEach(cleanup);

const NINE = ['東京', '横浜', '川崎', '大阪', '京都', '神戸', '名古屋', '札幌', '福岡'];

function open(testId = 'f') {
  fireEvent.click(screen.getByTestId(testId));
  return screen.getByRole('listbox');
}

describe('readOptions（原生の option をそのまま読む）', () => {
  it('map・条件・Fragment を開き、hidden は載せず、値が無ければ字を値にする', () => {
    const list = readOptions(
      <>
        <option value="">すべて</option>
        {['a', 'b'].map(v => <option key={v} value={v}>{v.toUpperCase()}</option>)}
        {NINE.length === 0 && <option value="x">出ない</option>}
        <option value="h" hidden>隠す</option>
        <option>字が値</option>
        <option value={3} disabled data-search="さん">数{3}</option>
      </>,
    );
    expect(list).toEqual([
      { value: '', label: 'すべて', disabled: undefined, search: undefined },
      { value: 'a', label: 'A', disabled: undefined, search: undefined },
      { value: 'b', label: 'B', disabled: undefined, search: undefined },
      { value: '字が値', label: '字が値', disabled: undefined, search: undefined },
      { value: '3', label: '数3', disabled: true, search: 'さん' },
    ]);
  });
});

describe('SelectField', () => {
  it('🔴 onChange は原生と同じ e.target.value（文字列）で届き、null の値は空の選択肢に当たる', () => {
    const onChange = vi.fn();
    render(
      <SelectField value={null} onChange={onChange} data-testid="f" aria-label="種別">
        <option value="">すべて</option>
        <option value={7}>七</option>
      </SelectField>,
    );
    expect(screen.getByTestId('f').textContent).toContain('すべて');
    open();
    fireEvent.click(screen.getByRole('option', { name: '七' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].target.value).toBe('7');
    expect(onChange.mock.calls[0][0].currentTarget.value).toBe('7');
  });

  it('disabled は開かず、押せない選択肢は選べない', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <SelectField value="a" onChange={onChange} disabled data-testid="f" aria-label="種別"><option value="a">A</option></SelectField>,
    );
    fireEvent.click(screen.getByTestId('f'));
    expect(screen.queryByRole('listbox')).toBeNull();
    rerender(
      <SelectField value="a" onChange={onChange} data-testid="f" aria-label="種別">
        <option value="a">A</option>
        <option value="b" disabled>B</option>
      </SelectField>,
    );
    open();
    fireEvent.click(screen.getByRole('option', { name: 'B' }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('幅はいちばん長い名前で取る（選び直しても隣を押さない・裁定 111）。action は席を取らない', () => {
    const { rerender } = render(
      <SelectField value="a" onChange={() => {}} data-testid="f" aria-label="種別">
        <option value="a">短</option>
        <option value="b">とても長い名前</option>
      </SelectField>,
    );
    const reserved = () => Array.from(screen.getByTestId('f').querySelectorAll<HTMLElement>('[data-reserve]')).map(e => e.dataset.reserve);
    expect(reserved()).toEqual(['短', 'とても長い名前']);
    rerender(
      <SelectField value="" action placeholder="操作" onChange={() => {}} data-testid="f" aria-label="種別">
        <option value="a">短</option>
      </SelectField>,
    );
    expect(reserved()).toEqual([]);
  });

  it('🔴 幅の指定が無ければ横並びで潰れない（原生と同じ）。伸び縮みの指定があるときだけ縮める', () => {
    const { rerender } = render(<SelectField value="a" onChange={() => {}} data-testid="f" aria-label="種別"><option value="a">A</option></SelectField>);
    expect(screen.getByTestId('f').className).toContain('shrink-0');
    expect(screen.getByTestId('f').className).not.toContain('min-w-0');
    for (const fluid of ['w-full', 'flex-1', 'min-w-0', 'w-full sm:w-40']) {
      rerender(<SelectField value="a" onChange={() => {}} data-testid="f" aria-label="種別" className={fluid}><option value="a">A</option></SelectField>);
      expect(screen.getByTestId('f').className).toContain('min-w-0');
      expect(screen.getByTestId('f').className).not.toContain('shrink-0');
    }
  });

  it('🔴 action は字を変えず印も付けず、同じ値を続けて選んでも毎回実行する', () => {
    const onChange = vi.fn();
    render(
      <SelectField value="run" action placeholder="操作" onChange={onChange} data-testid="f" aria-label="操作">
        <option value="run">実行</option>
      </SelectField>,
    );
    expect(screen.getByTestId('f').textContent).toContain('操作');
    expect(screen.getByTestId('f').textContent).not.toContain('実行');
    open();
    expect(screen.getByRole('option', { name: '実行' }).getAttribute('aria-selected')).toBe('false');
    fireEvent.click(screen.getByRole('option', { name: '実行' }));
    open();
    fireEvent.click(screen.getByRole('option', { name: '実行' }));
    expect(onChange).toHaveBeenCalledTimes(2);
  });
});

describe('検索欄（9 項目以上）', () => {
  const searchBox = () => document.querySelector<HTMLInputElement>('[data-select-float] input');
  function renderNine(onChange = vi.fn()) {
    render(
      <SelectField value="東京" onChange={onChange} data-testid="f" aria-label="場所">
        {NINE.map(n => <option key={n} value={n} data-search={n === '札幌' ? 'さっぽろ sapporo' : undefined}>{n}</option>)}
      </SelectField>,
    );
    return onChange;
  }

  it('8 項目までは出ない・9 項目で出る', () => {
    render(
      <SelectField value="東京" onChange={() => {}} data-testid="g" aria-label="場所">
        {NINE.slice(0, 8).map(n => <option key={n} value={n}>{n}</option>)}
      </SelectField>,
    );
    open('g');
    expect(searchBox()).toBeNull();
    cleanup();
    renderNine();
    open();
    expect(searchBox()!).toBeTruthy();
  });

  it('🔴 読み・半角全角で絞れ、絞った先頭を Enter で選ぶ', () => {
    const onChange = renderNine();
    open();
    const input = searchBox()!;
    fireEvent.change(input, { target: { value: 'サッポロ' } });
    expect(screen.getAllByRole('option').map(o => o.textContent)).toEqual(['札幌']);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange.mock.calls[0][0].target.value).toBe('札幌');
  });

  it('当たらなければ「無い」と言い、Enter では何も選ばない', () => {
    const onChange = renderNine();
    open();
    const input = searchBox()!;
    fireEvent.change(input, { target: { value: 'zzz' } });
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(screen.getByRole('presentation')).toBeTruthy();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('🔴 日本語の組字中の Enter／Esc は確定に使うので、選ばず閉じない', () => {
    const onChange = renderNine();
    open();
    const input = searchBox()!;
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    fireEvent.keyDown(input, { key: 'Escape', isComposing: true });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole('listbox')).toBeTruthy();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('検索欄の空白は字として打てる（空白で選んでしまわない）', () => {
    const onChange = renderNine();
    open();
    fireEvent.keyDown(searchBox()!, { key: ' ' });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole('listbox')).toBeTruthy();
  });

  it('🔴 原生の block 指定を持ち込んでも、字と矢印は 1 行のまま（画面幅つきも同じ・flex-1 と hidden は触らない）', () => {
    render(
      <>
        <SelectField value="a" onChange={() => {}} className="mt-1 block w-full" data-testid="b"><option value="a">A</option></SelectField>
        <SelectField value="a" onChange={() => {}} className="hidden sm:block flex-1" data-testid="r"><option value="a">A</option></SelectField>
      </>,
    );
    const b = screen.getByTestId('b').className.split(/\s+/);
    expect(b).toContain('inline-flex');
    expect(b).not.toContain('block');
    expect(b).toEqual(expect.arrayContaining(['mt-1', 'w-full']));
    const r = screen.getByTestId('r').className.split(/\s+/);
    expect(r).toEqual(expect.arrayContaining(['hidden', 'sm:inline-flex', 'flex-1']));
    expect(r).not.toContain('sm:block');
  });
});
