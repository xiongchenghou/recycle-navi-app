// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import DateField, { type DateFieldProps } from './DateField';
import { useLayer } from '../../hooks/useLayer';
import { isTopLayer } from '../../utils/layerStack';
import Modal from './Modal';
import { jstToday } from '../../utils/transitionalDeduction';

afterEach(cleanup);

function Day(props: { initial?: string; spy?: (v: string) => void; min?: string; max?: string; required?: boolean; birth?: boolean; onEnter?: () => void }) {
  const [v, setV] = useState(props.initial ?? '');
  return (
    <>
      <DateField testId="f" ariaLabel="日付" value={v} min={props.min} max={props.max} required={props.required} birth={props.birth} onEnter={props.onEnter}
        onChange={x => { setV(x); props.spy?.(x); }} />
      <output data-testid="parent">{v}</output>
      <button type="button">外</button>
    </>
  );
}

function Range(props: { from?: string; to?: string; allowOpen?: boolean; spy?: (v: { from: string; to: string }) => void; max?: string }) {
  const [v, setV] = useState({ from: props.from ?? '', to: props.to ?? '' });
  return (
    <>
      <DateField kind="range" testIdFrom="a" testIdTo="b" ariaLabel="期間" from={v.from} to={v.to} allowOpen={props.allowOpen} max={props.max}
        onChange={x => { setV(x); props.spy?.(x); }} />
      <button type="button">外</button>
    </>
  );
}

const input = (id = 'f') => screen.getByTestId(id) as HTMLInputElement;
const clickInput = (el: HTMLInputElement) => { el.focus(); fireEvent.click(el); };
const panel = () => screen.queryByTestId('date-panel');

describe('DateField 単日', () => {
  it('打った字を読んで整形し、親へ ISO で渡す（8 桁・全角・和暦）', () => {
    const spy = vi.fn();
    render(<Day spy={spy} />);
    fireEvent.change(input(), { target: { value: '20261103' } });
    expect(spy).toHaveBeenLastCalledWith('2026-11-03');
    expect(input().value).toBe('2026/11/03');
    fireEvent.change(input(), { target: { value: '２０２６／１１／５' } });
    fireEvent.blur(input());
    expect(spy).toHaveBeenLastCalledWith('2026-11-05');
    fireEvent.change(input(), { target: { value: 'S50.3.12' } });
    fireEvent.blur(input());
    expect(spy).toHaveBeenLastCalledWith('1975-03-12');
  });

  it('原生 date 欄の前提の fireEvent.change(ISO) でも通る（既存テストの互換）', () => {
    const spy = vi.fn();
    render(<Day spy={spy} />);
    fireEvent.change(input(), { target: { value: '2026-10-01' } });
    expect(spy).toHaveBeenLastCalledWith('2026-10-01');
    expect(input().value).toBe('2026/10/01');
  });

  it('範囲外は赤枠と小札で言い、直前の値を親から失わせない', () => {
    const spy = vi.fn();
    render(<Day initial="2026-11-01" max="2026-11-05" spy={spy} />);
    fireEvent.change(input(), { target: { value: '20261231' } });
    expect(spy).not.toHaveBeenCalled();
    expect(screen.getByTestId('parent').textContent).toBe('2026-11-01');
    fireEvent.blur(input());
    expect(screen.getByTestId('date-field-error').textContent).toContain('2026/11/05');
    expect(input().getAttribute('aria-invalid')).toBe('true');
  });

  it('読めない字は blur で言う・値は変えない', () => {
    const spy = vi.fn();
    render(<Day initial="2026-11-01" spy={spy} />);
    fireEvent.change(input(), { target: { value: 'あいう' } });
    fireEvent.blur(input());
    expect(screen.getByTestId('date-field-error')).toBeTruthy();
    expect(spy).not.toHaveBeenCalled();
    // 表単の送信も止まる（原生の date 欄が持っていた保証）
    expect(input().validity.customError).toBe(true);
  });

  it('required で空のまま離れると言う・× は出ない', () => {
    render(<Day required />);
    expect(screen.queryByTestId('date-field-clear')).toBeNull();
    fireEvent.blur(input());
    expect(screen.getByTestId('date-field-error')).toBeTruthy();
  });

  it('× の席は空でも取ってある（裁定 111・値が入っても枠の中が動かない）', () => {
    render(<Day />);
    const x = screen.getByTestId('date-field-clear');
    expect(x.className).toContain('invisible');
    fireEvent.change(input(), { target: { value: '2026-10-01' } });
    expect(screen.getByTestId('date-field-clear').className).not.toContain('invisible');
    fireEvent.click(screen.getByTestId('date-field-clear'));
    expect(screen.getByTestId('parent').textContent).toBe('');
    expect(input().value).toBe('');
  });

  it('枠を押すと日歴が開く・Tab で入っただけでは開かない（問答卡③）', () => {
    render(<><button type="button">前</button><Day /></>);
    input().focus();
    fireEvent.focus(input());
    expect(panel()).toBeNull();
    clickInput(input());
    expect(panel()).toBeTruthy();
  });

  it('日を押すと親へ渡って閉じ、光標は枠に戻る', () => {
    const spy = vi.fn();
    render(<Day initial="2026-11-01" spy={spy} />);
    clickInput(input());
    fireEvent.click(panel()!.querySelector('button[data-day="2026-11-15"]')!);
    expect(spy).toHaveBeenLastCalledWith('2026-11-15');
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(input());
  });

  it('max より後の日は押せない', () => {
    render(<Day initial="2026-11-01" max="2026-11-05" />);
    clickInput(input());
    expect((panel()!.querySelector('button[data-day="2026-11-06"]') as HTMLButtonElement).disabled).toBe(true);
    expect((panel()!.querySelector('button[data-day="2026-11-05"]') as HTMLButtonElement).disabled).toBe(false);
  });

  it('生年月日: 空で開くと年盤 → 月 → 日', () => {
    const spy = vi.fn();
    render(<Day birth spy={spy} />);
    clickInput(input());
    const year = panel()!.querySelector<HTMLButtonElement>('button[data-year]:not(:disabled)');
    expect(year).toBeTruthy();
    const y = year!.dataset.year;
    fireEvent.click(year!);
    fireEvent.click(panel()!.querySelector('button[data-month="3"]')!);
    fireEvent.click(panel()!.querySelector(`button[data-day="${y}-03-12"]`)!);
    expect(spy).toHaveBeenLastCalledWith(`${y}-03-12`);
  });

  it('↑↓ で光標の段を増減する', () => {
    const spy = vi.fn();
    render(<Day initial="2026-11-05" spy={spy} />);
    input().setSelectionRange(9, 9);
    fireEvent.keyDown(input(), { key: 'ArrowUp' });
    expect(spy).toHaveBeenLastCalledWith('2026-11-06');
  });

  it('回車: 親の値が新しくなってから onEnter（顧客詳細の回車保存の前提）', () => {
    const seen: string[] = [];
    function Host() {
      const [v, setV] = useState('2026-01-01');
      return <DateField testId="f" value={v} onChange={setV} onEnter={() => seen.push(v)} />;
    }
    render(<Host />);
    fireEvent.change(input(), { target: { value: '2026/2/3' } });
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(input().value).toBe('2026/02/03');
    expect(seen).toEqual(['2026-02-03']);
  });

  it('回車: 読めない字なら onEnter を呼ばない', () => {
    const onEnter = vi.fn();
    render(<Day onEnter={onEnter} />);
    fireEvent.change(input(), { target: { value: '99999' } });
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(onEnter).not.toHaveBeenCalled();
    expect(screen.getByTestId('date-field-error')).toBeTruthy();
  });

  it('親が値を変えたら打ちかけより親に従う', () => {
    function Host() {
      const [v, setV] = useState('2026-01-01');
      return (<><DateField testId="f" value={v} onChange={setV} /><button type="button" onClick={() => setV('2026-05-05')}>親</button></>);
    }
    render(<Host />);
    fireEvent.change(input(), { target: { value: '2026/' } });
    fireEvent.click(screen.getByText('親'));
    expect(input().value).toBe('2026/05/05');
  });
});

describe('DateField Escape の順序', () => {
  function InModal({ onClose }: { onClose: () => void }) {
    const [v, setV] = useState('2026-11-01');
    useLayer('host-modal', true);
    return (
      // eslint-disable-next-line jsx-a11y/no-static-element-interactions
      <div onKeyDown={e => { if (e.key === 'Escape' && isTopLayer('host-modal')) onClose(); }}>
        <DateField testId="f" value={v} onChange={setV} />
      </div>
    );
  }

  it('開いている → 閉じるだけ / 打ちかけ → 戻すだけ / どちらでもない → 弹窗へ渡す', () => {
    const onClose = vi.fn();
    render(<InModal onClose={onClose} />);
    clickInput(input());
    expect(panel()).toBeTruthy();
    fireEvent.keyDown(input(), { key: 'Escape' });
    expect(panel()).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.change(input(), { target: { value: '2026/1' } });
    fireEvent.keyDown(input(), { key: 'Escape' });
    expect(input().value).toBe('2026/11/01');
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(input(), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('組字中の Escape・Enter は何もしない（日本語入力の取消を横取りしない）', () => {
    const onClose = vi.fn();
    render(<InModal onClose={onClose} />);
    clickInput(input());
    fireEvent.keyDown(input(), { key: 'Escape', isComposing: true });
    expect(panel()).toBeTruthy();
    fireEvent.keyDown(input(), { key: 'Enter', keyCode: 229 });
    expect(panel()).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('日歴の中の鍵盤も親の弹窗へ漏らさない（portal でも React 木は親へ泡立つ）', () => {
    const onClose = vi.fn();
    render(<InModal onClose={onClose} />);
    clickInput(input());
    fireEvent.keyDown(panel()!, { key: 'Escape' });
    expect(panel()).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(input());
  });
});

describe('DateField 本物の Modal の中', () => {
  function Host({ onClose }: { onClose: () => void }) {
    const [v, setV] = useState('2026-11-01');
    return <Modal title="t" onClose={onClose}><DateField testId="f" value={v} onChange={setV} /></Modal>;
  }

  it('Escape は 日歴 → 打ちかけ → 弹窗 の順に 1 段ずつ', () => {
    const onClose = vi.fn();
    render(<Host onClose={onClose} />);
    clickInput(input());
    fireEvent.keyDown(input(), { key: 'Escape' });
    expect(panel()).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.change(input(), { target: { value: '2026/1' } });
    fireEvent.keyDown(input(), { key: 'Escape' });
    expect(input().value).toBe('2026/11/01');
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(input(), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('閉じた枠から Alt+↓ で開くと、見えてから光標が日歴へ入る（実機は隠れた要素へ focus できない）', () => {
    render(<Day initial="2026-11-05" />);
    input().focus();
    const seen: string[] = [];
    const onFocusIn = (e: FocusEvent) => {
      const p = panel();
      if (p?.contains(e.target as Node)) seen.push(p.style.visibility);
    };
    document.addEventListener('focusin', onFocusIn);
    fireEvent.keyDown(input(), { key: 'ArrowDown', altKey: true });
    document.removeEventListener('focusin', onFocusIn);
    expect(seen).toEqual(['visible']);
    expect((document.activeElement as HTMLElement).dataset.day).toBe('2026-11-05');
  });

  it('起止: 鍵盤で開始日を選んだら光標は日歴に残り、続けて終了日を矢印で選べる', () => {
    render(<Range from="2026-11-01" to="2026-11-05" />);
    input('a').focus();
    fireEvent.keyDown(input('a'), { key: 'ArrowDown', altKey: true });
    const first = document.activeElement as HTMLButtonElement;
    expect(first.dataset.day).toBe('2026-11-01');
    fireEvent.click(first);
    expect(panel()).not.toBeNull();
    expect((document.activeElement as HTMLElement).dataset.day).toBe('2026-11-01');
  });

  it('日歴の中の鍵盤も弹窗を閉じない（光標が日歴の中でも）', () => {
    const onClose = vi.fn();
    render(<Host onClose={onClose} />);
    clickInput(input());
    fireEvent.keyDown(input(), { key: 'ArrowDown', altKey: true });
    expect(panel()!.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(panel()).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(input());
  });

  it('日歴の上の押下は親へ泡立たない（覆いを押した扱いで閉じない）', () => {
    const parentClick = vi.fn();
    const parentDown = vi.fn();
    render(
      // eslint-disable-next-line jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events
      <div onClick={parentClick} onMouseDown={parentDown}><DateField testId="f" value="2026-11-01" onChange={() => {}} /></div>,
    );
    clickInput(input());
    parentClick.mockClear();
    fireEvent.mouseDown(panel()!);
    fireEvent.click(panel()!);
    expect(parentClick).not.toHaveBeenCalled();
    expect(parentDown).not.toHaveBeenCalled();
  });
});

describe('DateField 字を消す・貼る', () => {
  it('字を全部消したらその場で空を知らせる（required は知らせない）', () => {
    const spy = vi.fn();
    const { unmount } = render(<Day initial="2026-11-01" spy={spy} />);
    fireEvent.change(input(), { target: { value: '' } });
    expect(spy).toHaveBeenLastCalledWith('');
    unmount();
    const spy2 = vi.fn();
    render(<Day initial="2026-11-01" required spy={spy2} />);
    fireEvent.change(input(), { target: { value: '' } });
    expect(spy2).not.toHaveBeenCalled();
  });

  it('日時は貼り付けた 2026-11-05T14:30 を分けて受ける', () => {
    const spy = vi.fn();
    render(<DateField kind="datetime" testId="f" value="" onChange={spy} />);
    fireEvent.change(input(), { target: { value: '2026-11-05T14:30' } });
    expect(spy).toHaveBeenLastCalledWith('2026-11-05T14:30');
    expect(input().value).toBe('2026/11/05');
  });

  it('親の検査の誤り（invalid）でも aria-invalid が立つ', () => {
    render(<DateField testId="f" invalid value="2026-11-01" onChange={() => {}} />);
    expect(input().getAttribute('aria-invalid')).toBe('true');
  });
});

describe('DateField 期間', () => {
  it('2 回押して確定する。1 回目では親へ知らせない', () => {
    const spy = vi.fn();
    render(<Range from="2026-11-01" to="2026-11-05" spy={spy} />);
    clickInput(input('a'));
    fireEvent.click(panel()!.querySelector('button[data-day="2026-11-10"]')!);
    expect(spy).not.toHaveBeenCalled();
    expect(input('a').value).toBe('2026/11/10');
    fireEvent.click(panel()!.querySelector('button[data-day="2026-11-20"]')!);
    expect(spy).toHaveBeenLastCalledWith({ from: '2026-11-10', to: '2026-11-20' });
    expect(panel()).toBeNull();
  });

  it('逆の順に押すと入れ替える', () => {
    const spy = vi.fn();
    render(<Range from="2026-11-10" to="2026-11-12" spy={spy} />);
    clickInput(input('a'));
    fireEvent.click(panel()!.querySelector('button[data-day="2026-11-20"]')!);
    fireEvent.click(panel()!.querySelector('button[data-day="2026-11-05"]')!);
    expect(spy).toHaveBeenLastCalledWith({ from: '2026-11-05', to: '2026-11-20' });
  });

  it('allowOpen なし: 片方だけで離れると「もう片方も」と言い、親へ渡さない', () => {
    const spy = vi.fn();
    render(<Range spy={spy} />);
    fireEvent.change(input('a'), { target: { value: '2026-11-01' } });
    fireEvent.blur(input('a'));
    expect(spy).not.toHaveBeenCalled();
    expect(screen.getByTestId('date-field-error')).toBeTruthy();
  });

  it('allowOpen: 片方だけで親へ渡す（「この日以降」）', () => {
    const spy = vi.fn();
    render(<Range allowOpen spy={spy} />);
    fireEvent.change(input('a'), { target: { value: '2026-11-01' } });
    expect(spy).toHaveBeenLastCalledWith({ from: '2026-11-01', to: '' });
    expect(screen.queryByTestId('date-field-error')).toBeNull();
  });

  it('打って from が to を越えたら to を押して揃える', () => {
    const spy = vi.fn();
    render(<Range from="2026-11-01" to="2026-11-05" spy={spy} />);
    fireEvent.change(input('a'), { target: { value: '2026-11-20' } });
    expect(spy).toHaveBeenLastCalledWith({ from: '2026-11-20', to: '2026-11-20' });
  });

  it('× で両方消す', () => {
    const spy = vi.fn();
    render(<Range from="2026-11-01" to="2026-11-05" spy={spy} />);
    fireEvent.click(screen.getByTestId('date-field-clear'));
    expect(spy).toHaveBeenLastCalledWith({ from: '', to: '' });
    expect(input('a').value).toBe('');
    expect(input('b').value).toBe('');
  });
});

describe('DateField 月', () => {
  function Month(p: { spy: (v: string) => void; max?: string }) {
    const [v, setV] = useState('2026-11');
    return <DateField kind="month" testId="f" value={v} max={p.max} onChange={x => { setV(x); p.spy(x); }} />;
  }

  it('打っても押しても YYYY-MM', () => {
    const spy = vi.fn();
    render(<Month spy={spy} />);
    fireEvent.change(input(), { target: { value: '2026/3' } });
    fireEvent.blur(input());
    expect(spy).toHaveBeenLastCalledWith('2026-03');
    clickInput(input());
    fireEvent.click(panel()!.querySelector('button[data-month="7"]')!);
    expect(spy).toHaveBeenLastCalledWith('2026-07');
    expect(panel()).toBeNull();
  });

  it('max の月より後は押せない', () => {
    const spy = vi.fn();
    render(<Month spy={spy} max="2026-11" />);
    clickInput(input());
    expect((panel()!.querySelector('button[data-month="12"]') as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('DateField 日付＋時刻', () => {
  function Dt(p: { initial?: string; spy: (v: string) => void; required?: boolean }) {
    const [v, setV] = useState(p.initial ?? '');
    return <DateField kind="datetime" testId="f" required={p.required} value={v} onChange={x => { setV(x); p.spy(x); }} />;
  }
  const time = () => document.querySelector('input[data-date-part="t"]') as HTMLInputElement;

  it('両方そろって初めて親へ渡す', () => {
    const spy = vi.fn();
    render(<Dt spy={spy} />);
    fireEvent.change(input(), { target: { value: '2026-11-05' } });
    expect(spy).not.toHaveBeenCalled();
    fireEvent.change(time(), { target: { value: '14:30' } });
    expect(spy).toHaveBeenLastCalledWith('2026-11-05T14:30');
  });

  it('既存の値を分けて出す・日を押しても閉じない', () => {
    const spy = vi.fn();
    render(<Dt initial="2026-11-05T09:05" spy={spy} />);
    expect(input().value).toBe('2026/11/05');
    expect(time().value).toBe('09:05');
    clickInput(input());
    fireEvent.click(panel()!.querySelector('button[data-day="2026-11-06"]')!);
    expect(spy).toHaveBeenLastCalledWith('2026-11-06T09:05');
    expect(panel()).toBeTruthy();
    fireEvent.click(panel()!.querySelector('button[data-time-part="minute"][data-time-value="30"]')!);
    expect(spy).toHaveBeenLastCalledWith('2026-11-06T09:30');
  });

  it('片方だけで離れると言う', () => {
    const spy = vi.fn();
    render(<Dt spy={spy} />);
    fireEvent.change(input(), { target: { value: '2026-11-05' } });
    fireEvent.blur(input());
    expect(screen.getByTestId('date-field-error')).toBeTruthy();
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('DateField 状態', () => {
  it('readOnly: 日歴も × も出さない', () => {
    render(<DateField testId="f" readOnly value="2026-11-05" onChange={() => {}} />);
    expect(screen.queryByTestId('date-field-open')).toBeNull();
    expect(screen.queryByTestId('date-field-clear')).toBeNull();
    clickInput(input());
    expect(panel()).toBeNull();
  });

  it('disabled: 開かない', () => {
    render(<DateField testId="f" disabled value="2026-11-05" onChange={() => {}} />);
    fireEvent.click(input());
    expect(panel()).toBeNull();
    expect(input().disabled).toBe(true);
  });

  it('loading: 枠の形のまま aria-busy で入力欄を出さない', () => {
    const { container } = render(<DateField testId="f" loading value="" onChange={() => {}} />);
    expect(container.querySelector('[aria-busy="true"]')).toBeTruthy();
    expect(screen.queryByTestId('f')).toBeNull();
  });

  it('外を押すと閉じて読み直す', () => {
    render(<Day initial="2026-11-01" />);
    clickInput(input());
    expect(panel()).toBeTruthy();
    fireEvent.pointerDown(screen.getByText('外'));
    expect(panel()).toBeNull();
  });

  it('型: DateFieldProps は値の形で kind を区別する', () => {
    const ok: DateFieldProps = { kind: 'range', from: '', to: '', onChange: r => r.from };
    expect(ok.kind).toBe('range');
  });
});

describe('起止の欄を移るときの確定（Codex 指摘 #1326）', () => {
  it('11/3 → Tab → 11/5 → 離れる: 終了は打った 11/5 のまま', () => {
    const onChange = vi.fn();
    function Host() {
      const [v, setV] = useState({ from: '2026-10-01', to: '2026-10-31' });
      return <DateField kind="range" ariaLabelFrom="開始" ariaLabelTo="終了" from={v.from} to={v.to} onChange={(n) => { onChange(n); setV(n); }} />;
    }
    const { container } = render(<Host />);
    const from = container.querySelector<HTMLInputElement>('input[data-date-part="a"]')!;
    const to = container.querySelector<HTMLInputElement>('input[data-date-part="b"]')!;
    from.focus();
    fireEvent.change(from, { target: { value: '11/3' } });
    to.focus();
    fireEvent.change(to, { target: { value: '11/5' } });
    to.blur();
    const year = jstToday().slice(0, 4);
    expect(onChange.mock.calls.at(-1)![0]).toEqual({ from: `${year}-11-03`, to: `${year}-11-05` });
  });
});

describe('DateField 鍵盤の月送り（光標が新しい月の同じ日へ移る）', () => {
  const openByKeyboard = () => {
    input().focus();
    fireEvent.keyDown(input(), { key: 'ArrowDown', altKey: true });
  };
  const focusedDay = () => (document.activeElement as HTMLElement).dataset.day;
  const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });

  it('PageDown は次の月・PageUp は前の月（画面の外の月でも光標が付いていく）', () => {
    render(<Day initial="2026-11-05" />);
    openByKeyboard();
    expect(focusedDay()).toBe('2026-11-05');
    press('PageDown');
    expect(focusedDay()).toBe('2026-12-05');
    press('PageUp');
    press('PageUp');
    expect(focusedDay()).toBe('2026-10-05');
  });

  it('次の月に同じ日が無ければ月末へ寄せる（10/31 → 11/30）', () => {
    render(<Day initial="2026-10-31" />);
    openByKeyboard();
    press('PageDown');
    expect(focusedDay()).toBe('2026-11-30');
  });

  it('max を越える月へは動かない', () => {
    render(<Day initial="2026-11-05" max="2026-11-30" />);
    openByKeyboard();
    press('PageDown');
    expect(focusedDay()).toBe('2026-11-05');
  });
});

describe('DateField 月盤の鍵盤', () => {
  function Month() {
    const [v, setV] = useState('2026-05');
    return <DateField kind="month" testId="f" value={v} onChange={setV} />;
  }
  const focusedMonth = () => (document.activeElement as HTMLElement).dataset.month;
  const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });

  it('←→ は 1 つ・↑↓ は 4 つ動く', () => {
    render(<Month />);
    clickInput(input());
    (panel()!.querySelector('button[data-month="5"]') as HTMLButtonElement).focus();
    press('ArrowRight');
    expect(focusedMonth()).toBe('6');
    press('ArrowLeft');
    expect(focusedMonth()).toBe('5');
    press('ArrowDown');
    expect(focusedMonth()).toBe('9');
    press('ArrowUp');
    expect(focusedMonth()).toBe('5');
  });
});

describe('DateField 年盤の鍵盤', () => {
  it('←→ は 1 つ動き、PageDown では動かない（1 枚 12 個なので送り先が無い）', () => {
    render(<Day birth />);
    clickInput(input());
    const cells = Array.from(panel()!.querySelectorAll<HTMLButtonElement>('button[data-year]:not(:disabled)'));
    expect(cells.length).toBe(12);
    cells[0]!.focus();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(cells[1]);
    fireEvent.keyDown(document.activeElement!, { key: 'PageDown' });
    expect(document.activeElement).toBe(cells[1]);
  });
});

describe('DateField 欄が消えるとき', () => {
  it('誤りを出したまま消えたら親の誤りを消す（親の保存を止めたままにしない）', () => {
    const onErrorChange = vi.fn();
    const { unmount } = render(<DateField testId="f" value="2026-11-05" onChange={() => {}} onErrorChange={onErrorChange} />);
    fireEvent.change(input(), { target: { value: 'あいう' } });
    fireEvent.blur(input());
    expect(onErrorChange).toHaveBeenLastCalledWith(expect.stringMatching(/.+/));
    unmount();
    expect(onErrorChange).toHaveBeenLastCalledWith('');
  });

  it('誤りが無ければ消えるときも親へ知らせない', () => {
    const onErrorChange = vi.fn();
    const { unmount } = render(<DateField testId="f" value="2026-11-05" onChange={() => {}} onErrorChange={onErrorChange} />);
    unmount();
    expect(onErrorChange).not.toHaveBeenCalled();
  });
});

describe('手機の幅（外側が中身の幅に縮む箱でも潰れない）', () => {
  // jsdom は幅を測れない。実測（390px）: 自前の幅が無いと「2026/12/21」に 90px 要る欄が 25px まで縮んだ
  it('🔴 期間と日時の日付の欄は、手機では自前の幅を持つ（縮むことはできる）', () => {
    render(<><Range from="2026-12-01" to="2026-12-21" />
      <DateField kind="datetime" testId="dt" ariaLabel="日時" value="2026-12-21T10:00" onChange={() => undefined} /></>);
    for (const id of ['a', 'b', 'dt']) {
      const c = screen.getByTestId(id).className;
      expect(c, id).toContain('max-md:w-[98px]');
      expect(c, id).toContain('min-w-0');
      expect(c, id).toContain('flex-1');
    }
  });
});
