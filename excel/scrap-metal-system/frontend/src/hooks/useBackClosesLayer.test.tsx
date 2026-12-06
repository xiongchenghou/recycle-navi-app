// @vitest-environment jsdom
//
// 戻るは Escape と**同じ順序**でなければならない（`useBackClosesLayer.ts` の冒頭参照）。
// 順序の出どころを `utils/layerStack` 一本にしたので、ここではその一致を固定する。
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCallback, useEffect, useState } from 'react';
import { MemoryRouter, useLocation, useNavigate, type NavigateOptions, type To } from 'react-router-dom';
import { layerTokens, popLayer, pushLayer, resetLayerStack } from '../utils/layerStack';
import { useBackClosesLayer } from './useBackClosesLayer';

// Delay only the close's pop; releasing it still navigates the real MemoryRouter.
const delayedPop = vi.hoisted(() => ({ enabled: false, pending: [] as (() => void)[] }));
vi.mock('react-router-dom', async importActual => {
  const actual = await importActual<typeof import('react-router-dom')>();
  return { ...actual, useNavigate: () => {
    const navigate = actual.useNavigate();
    return useCallback((to: To | number, options?: NavigateOptions) => {
      if (typeof to === 'number') {
        if (delayedPop.enabled) delayedPop.pending.push(() => navigate(to));
        else navigate(to);
      } else navigate(to, options);
    }, [navigate]);
  } };
});

function Harness({ isOpen, onClose }: { isOpen: boolean; onClose: () => void | boolean }) {
  useBackClosesLayer({ isOpen, onClose, token: 'outer' });
  const navigate = useNavigate();
  return <button onClick={() => navigate(-1)}>戻る</button>;
}

function renderHarness(onClose: () => void | boolean) {
  const view = render(
    <MemoryRouter initialEntries={['/x']}>
      <Harness isOpen onClose={onClose} />
    </MemoryRouter>,
  );
  return view;
}

const goBack = () => act(() => { fireEvent.click(screen.getByRole('button', { name: '戻る' })); });

beforeEach(() => { resetLayerStack(); delayedPop.enabled = false; delayedPop.pending = []; });
afterEach(cleanup);

describe('useBackClosesLayer と層の帳簿', () => {
  it('開いている層は帳簿にも載る（Escape と戻るの順序を 1 か所から取る）', () => {
    renderHarness(vi.fn());
    expect(layerTokens()).toEqual(['outer']);
  });

  it('最前面なら戻るで閉じる', () => {
    const onClose = vi.fn();
    renderHarness(onClose);
    goBack();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('上に別の層が乗っている間は戻るで閉じない。層が外れれば次の戻るで閉じる', () => {
    const onClose = vi.fn();
    renderHarness(onClose);
    // 子部品が内側の層を開いた（履歴には積まない層）
    act(() => { pushLayer('inner'); });

    goBack();
    // ⚠️ ここが本命 — 内側の層が開いている間に奥の層を閉じてはいけない
    expect(onClose).not.toHaveBeenCalled();

    // 内側の層が閉じたら、戻るは元どおり効かなければならない
    // （＝弾いた分の履歴エントリを積み直していること）
    act(() => { popLayer('inner'); });
    goBack();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // 🔴 持ち主が「今は閉じられない」と言えること（未保存の確認を出した・保存中で断った）。
  // 断られた戻るは**無かったことにする** —— 消費された履歴エントリを積み直さないと、
  // 次の戻るで画面ごと離脱してしまう（打った内容がやはり消える。1 回遅れるだけ）。
  it('onClose が false を返したら、その戻るを取り消して次の戻るも受け取れる', () => {
    const onClose = vi.fn(() => false);
    renderHarness(onClose);

    goBack();
    expect(onClose).toHaveBeenCalledTimes(1);

    // 2 回目 —— エントリが積み直されていなければ、ここは呼ばれない
    goBack();
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  // 陽性対照の逆向き —— `void` を返す既存の呼び出し側は今までどおり「閉じた」扱い。
  // これが無いと、上の本は「常に積み直す」実装でも通ってしまう。
  it('onClose が void を返す層は今までどおり 1 回で閉じ、エントリを積み直さない', () => {
    const onClose = vi.fn();
    renderHarness(onClose);

    goBack();
    goBack();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

function ReopenHarness({ keepBodyMounted }: { keepBodyMounted: boolean }) {
  const [open, setOpen] = useState(false);
  const location = useLocation();
  useBackClosesLayer({ isOpen: open, token: 'reopen', onClose: () => setOpen(false) });
  return <>
    <button onClick={() => setOpen(true)}>開く</button>
    <button onClick={() => setOpen(false)}>閉じる</button>
    {(open || keepBodyMounted) && <div hidden={!open}>内層本文</div>}
    <output data-testid="open">{String(open)}</output>
    <output data-testid="marker">{JSON.stringify(location.state)}</output>
  </>;
}
// User return stays separate from the close command, as in the normal browser.
function ReturnButton() {
  const navigate = useNavigate();
  return <button onClick={() => navigate(-1)}>利用者の戻る</button>;
}
function reopenHarness(keepBodyMounted: boolean) {
  render(<MemoryRouter initialEntries={['/history']}><ReopenHarness keepBodyMounted={keepBodyMounted} /><ReturnButton /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: '開く' }));
  expect(screen.getByTestId('marker').textContent).toContain('reopen');
}

it.each([true, false])('close/pop/reopen preserves user return when body stays mounted=%s', keepBodyMounted => {
  reopenHarness(keepBodyMounted);
  fireEvent.click(screen.getByRole('button', { name: '閉じる' }));
  expect(screen.getByTestId('marker').textContent).not.toContain('reopen');
  fireEvent.click(screen.getByRole('button', { name: '開く' }));
  expect(screen.getByTestId('marker').textContent).toContain('reopen');
  fireEvent.click(screen.getByRole('button', { name: '利用者の戻る' }));
  expect(screen.getByTestId('open').textContent).toBe('false');
});

it('a delayed close pop cannot consume the reopened layer or leave it without a marker', () => {
  reopenHarness(false);
  delayedPop.enabled = true;
  fireEvent.click(screen.getByRole('button', { name: '閉じる' }));
  expect(delayedPop.pending).toHaveLength(1);
  expect(screen.getByTestId('marker').textContent).toContain('reopen');
  fireEvent.click(screen.getByRole('button', { name: '開く' }));
  delayedPop.enabled = false;
  act(() => delayedPop.pending.shift()!());
  expect(screen.getByTestId('open').textContent).toBe('true');
  expect(screen.getByTestId('marker').textContent).toContain('reopen');
  expect(layerTokens()).toEqual(['reopen']);
  fireEvent.click(screen.getByRole('button', { name: '利用者の戻る' }));
  expect(screen.getByTestId('open').textContent).toBe('false');
});

// 開いた直後（履歴の印がまだ見えない回）に親が閉じる。印を見届けていないので armed=false のまま
// pushed=true が残る。閉じ終わった後に積み直しの状態を戻さないと、次に開いたとき印が積まれず、
// 戻るを押すと層ではなくページごと離れてしまう（共有 hook: CustomerManagement・TransactionHistory・保存版の弾層）。
it('opens then closes before its marker is seen: the next opening still gets its own marker and Back closes it', () => {
  function AutoClose({ autoClose }: { autoClose: boolean }) {
    const [open, setOpen] = useState(false);
    const location = useLocation();
    useBackClosesLayer({ isOpen: open, token: 'quick', onClose: () => setOpen(false) });
    // hook の「積む」effect の後に走る＝同じ commit で印が届く前に閉じる
    useEffect(() => { if (open && autoClose) setOpen(false); }, [open, autoClose]);
    return <>
      <button onClick={() => setOpen(true)}>開く</button>
      <output data-testid="open">{String(open)}</output>
      <output data-testid="marker">{JSON.stringify(location.state)}</output>
    </>;
  }
  const view = render(<MemoryRouter initialEntries={['/history']}><AutoClose autoClose /><ReturnButton /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: '開く' }));
  expect(screen.getByTestId('open').textContent).toBe('false');
  expect(screen.getByTestId('marker').textContent).not.toContain('quick');

  view.rerender(<MemoryRouter initialEntries={['/history']}><AutoClose autoClose={false} /><ReturnButton /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: '開く' }));
  expect(screen.getByTestId('open').textContent).toBe('true');
  expect(screen.getByTestId('marker').textContent).toContain('quick');
  fireEvent.click(screen.getByRole('button', { name: '利用者の戻る' }));
  expect(screen.getByTestId('open').textContent).toBe('false');
});

it('closing a lower layer does not pop the upper marker; each owner reclaims its own entry', () => {
  function Nested() {
    const [outer, setOuter] = useState(false);
    const [inner, setInner] = useState(false);
    const location = useLocation();
    useBackClosesLayer({ isOpen: outer, token: 'outer-owned', onClose: () => setOuter(false) });
    useBackClosesLayer({ isOpen: inner, token: 'inner-owned', onClose: () => setInner(false) });
    return <>
      <button onClick={() => setOuter(true)}>外を開く</button>
      <button onClick={() => setInner(true)}>内を開く</button>
      <button onClick={() => setOuter(false)}>外だけ閉じる</button>
      <button onClick={() => setInner(false)}>内を閉じる</button>
      <output data-testid="marker">{JSON.stringify(location.state)}</output>
    </>;
  }
  render(<MemoryRouter><Nested /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: '外を開く' }));
  fireEvent.click(screen.getByRole('button', { name: '内を開く' }));
  fireEvent.click(screen.getByRole('button', { name: '外だけ閉じる' }));
  expect(screen.getByTestId('marker').textContent).toContain('inner-owned');
  expect(layerTokens()).toEqual(['inner-owned']);
  fireEvent.click(screen.getByRole('button', { name: '内を閉じる' }));
  expect(screen.getByTestId('marker').textContent).not.toContain('owned');
  expect(layerTokens()).toEqual([]);
});
