// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NewBuildBanner } from './NewBuildBanner';
import { useLayoutStore } from '../stores/useLayoutStore';
import type { ReleaseNote } from '../utils/releaseNotes';

beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(cleanup);

/** 例は全部作り物（実際の更新ではない） */
const note = (n: number, over: Partial<ReleaseNote> = {}): ReleaseNote => ({
  id: `20261119-n${n}`, date: '2026-11-19', area: 'slip', visible: true, ja: `見える変更その${n}`, zh: `看得见的变化之${n}`, ...over,
});
const many = (count: number) => Array.from({ length: count }, (_, i) => note(i + 1));
const listed = () => [...document.querySelectorAll('[data-note-id]')].map(el => el.getAttribute('data-note-id'));

/**
 * 「置きっぱなしの画面が古い JS を回し続ける」穴の、PC 側の手当て。
 * iPad 側は自動で入れ替えるが、PC は {@code beforeunload} が在るので報せるだけ。
 */
describe('新しい版が配られたことを言う', () => {
  it('新しい版が無い間は<b>何も出さない</b>（毎日の画面を汚さない）', () => {
    render(<NewBuildBanner show={false} hasUnsaved={false} onReload={() => {}} notes={many(2)} />);
    expect(screen.queryByTestId('new-build-banner')).toBeNull();
  });

  it('在れば横幅と釦が出る', () => {
    render(<NewBuildBanner show hasUnsaved={false} onReload={() => {}} notes={[]} />);
    expect(screen.getByTestId('new-build-banner')).toBeTruthy();
    expect(screen.getByTestId('new-build-reload')).toBeTruthy();
  });

  it('🔴 保存していないタブが在る便は、押す前に先に言う', () => {
    const { container } = render(<NewBuildBanner show hasUnsaved onReload={() => {}} notes={[]} />);
    const text = container.textContent ?? '';
    // 文言そのものではなく「未保存に触れているか」を見る（訳語を変えても壊れないように）
    expect(text).toMatch(/保存|Save|unsaved/i);
  });

  it('保存済みの便では未保存の注意を出さない（毎回おどかさない）', () => {
    const { container } = render(<NewBuildBanner show hasUnsaved={false} onReload={() => {}} notes={[]} />);
    expect(container.textContent ?? '').not.toMatch(/还没保存|保存していない|unsaved/i);
  });

  it('釦を押すと呼ばれる（読み込み直しは呼び出し側が持つ）', () => {
    const onReload = vi.fn();
    render(<NewBuildBanner show hasUnsaved={false} onReload={onReload} notes={many(2)} />);
    fireEvent.click(screen.getByTestId('new-build-reload'));
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it('🔴 「あとで」で閉じる道を作らない —— 閉じられると、忘れた端末がまた古い版を回す', () => {
    const { container } = render(<NewBuildBanner show hasUnsaved={false} onReload={() => {}} notes={many(2)} />);
    const buttons = [...container.querySelectorAll('button')];
    expect(buttons).toHaveLength(1);   // 読み込み直す釦だけ
  });

  it('🔴 釦が増える便（あと N 件・触る端末の開閉）でも、どれを押しても札と読み込み直す釦は消えない', () => {
    for (const compact of [false, true]) {
      const { container, unmount } = render(<NewBuildBanner show hasUnsaved={false} onReload={() => {}} notes={many(9)} compact={compact} />);
      for (let round = 0; round < 3; round++) {
        for (const b of [...container.querySelectorAll('button')]) {
          if (b.getAttribute('data-testid') !== 'new-build-reload') fireEvent.click(b);
        }
      }
      expect(screen.getByTestId('new-build-banner')).toBeTruthy();
      expect(screen.getByTestId('new-build-reload')).toBeTruthy();
      unmount();
    }
  });
});

/**
 * 🔴 何が変わったかを言う（大王 2026-11-19「你让我点更新就点更新了，但是更新哪里呀、也没地方说」）。
 * 問答卡「三个画面全做」「后台修正合成一句」・草稿 DcdTnSbRq9i7uyjgRVGbJQ。
 */
describe('今回の更新内容を並べる', () => {
  it('🔴 見える変更を 1 件 1 句で並べ、件数とどの画面かを言う', () => {
    render(<NewBuildBanner show hasUnsaved={false} onReload={() => {}} notes={[note(1), note(2, { area: 'cash', ja: '月結の伝票を現金合計に入れなくなりました' })]} />);
    expect(listed()).toEqual(['20261119-n2', '20261119-n1']);
    const text = screen.getByTestId('new-build-banner').textContent ?? '';
    expect(text).toContain('月結の伝票を現金合計に入れなくなりました');
    expect(text).toContain('見える変更その1');
    expect(text).toContain('現金');   // どの画面かの札
    expect(screen.getByTestId('new-build-count').textContent).toMatch(/2/);
  });

  it('画面の言語の句で出す（中文の画面は中文）', () => {
    useLayoutStore.setState({ locale: 'zh-CN' });
    render(<NewBuildBanner show hasUnsaved={false} onReload={() => {}} notes={[note(1)]} />);
    const text = screen.getByTestId('new-build-banner').textContent ?? '';
    expect(text).toContain('看得见的变化之1');
    expect(text).not.toContain('見える変更その1');
  });

  it('🔴 後台の修正は並べず 1 句にまとめて件数だけ言う', () => {
    render(<NewBuildBanner show hasUnsaved={false} onReload={() => {}} notes={[note(1), note(2, { visible: false, ja: '内部の話', zh: '内部的事' }), note(3, { visible: false, ja: '', zh: '' })]} />);
    expect(listed()).toEqual(['20261119-n1']);
    expect(screen.getByTestId('new-build-hidden').textContent).toMatch(/2/);
    expect(screen.getByTestId('new-build-banner').textContent).not.toContain('内部の話');
  });

  it('🔴 後台の修正だけの便は、空欄にせずそう言う', () => {
    render(<NewBuildBanner show hasUnsaved={false} onReload={() => {}} notes={[note(1, { visible: false })]} />);
    expect(screen.getByTestId('new-build-only-internal')).toBeTruthy();
    expect(listed()).toEqual([]);
    expect(screen.queryByTestId('new-build-count')).toBeNull();
  });

  it('🔴 読めなかった便はそう言い、読み込み直す釦は今までどおり出る', () => {
    const onReload = vi.fn();
    render(<NewBuildBanner show hasUnsaved={false} onReload={onReload} notes={null} />);
    expect(screen.getByTestId('new-build-unreadable')).toBeTruthy();
    expect(screen.queryByTestId('new-build-only-internal')).toBeNull();
    fireEvent.click(screen.getByTestId('new-build-reload'));
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it('🔴 置きっぱなしで溜まった便: 先に 5 件・「あと N 件」を押すと全部', () => {
    render(<NewBuildBanner show hasUnsaved={false} onReload={() => {}} notes={many(8)} />);
    expect(listed()).toHaveLength(5);
    expect(screen.getByTestId('new-build-count').textContent).toMatch(/8/);
    const more = screen.getByTestId('release-notes-more');
    expect(more.textContent).toMatch(/3/);
    fireEvent.click(more);
    expect(listed()).toHaveLength(8);
    expect(screen.queryByTestId('release-notes-more')).toBeNull();
  });

  it('5 件までは「あと N 件」を出さない', () => {
    render(<NewBuildBanner show hasUnsaved={false} onReload={() => {}} notes={many(5)} />);
    expect(listed()).toHaveLength(5);
    expect(screen.queryByTestId('release-notes-more')).toBeNull();
  });
});

describe('触る端末の下の札（compact）', () => {
  it('🔴 一覧は畳んで出す（消せない札で手機の画面を塞がない）・押すと先に 3 件・もう一度押すと畳む', () => {
    render(<NewBuildBanner show hasUnsaved={false} onReload={() => {}} notes={many(6)} compact />);
    expect(listed()).toEqual([]);
    const toggle = screen.getByTestId('new-build-notes-toggle');
    expect(toggle.textContent).toMatch(/6/);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(listed()).toHaveLength(3);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(screen.getByTestId('release-notes-more'));
    expect(listed()).toHaveLength(6);
    fireEvent.click(toggle);
    expect(listed()).toEqual([]);
  });

  it('読めなかった・後台だけの便は 1 句なので畳まずに言う（開閉の釦は出さない）', () => {
    const { unmount } = render(<NewBuildBanner show hasUnsaved={false} onReload={() => {}} notes={null} compact />);
    expect(screen.getByTestId('new-build-unreadable')).toBeTruthy();
    expect(screen.queryByTestId('new-build-notes-toggle')).toBeNull();
    unmount();
    render(<NewBuildBanner show hasUnsaved={false} onReload={() => {}} notes={[note(1, { visible: false })]} compact />);
    expect(screen.getByTestId('new-build-only-internal')).toBeTruthy();
    expect(screen.queryByTestId('new-build-notes-toggle')).toBeNull();
  });
});
