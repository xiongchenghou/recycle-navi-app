// @vitest-environment jsdom
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProfileFace } from './CounterFaces';

vi.mock('../../i18n/useI18n', () => ({ useI18n: () => ({ t: (key: string) => key, lang: 'ja-JP', setLang: () => {} }) }));
vi.mock('../../hooks/useMeasuredBox', () => ({ useMeasuredBox: () => [() => {}, { width: 984, height: 600 }] }));
afterEach(cleanup);

function visit() {
  const changed = vi.fn();
  function Visit() {
    const [phone, setPhone] = useState('');
    return <ProfileFace name="合成 太郎" address="合成市1-2" phone={phone}
      plate={{ region: '', plateClass: '', kana: '', plateNo: '1234' }} fromIdDoc
      onChangeName={() => {}} onChangeAddress={() => {}} onChangePhone={value => { changed(value); setPhone(value); }}
      onConfirm={() => {}} onBack={null} />;
  }
  const rendered = render(<Visit />);
  fireEvent.click(screen.getByTestId('counter-row-phone'));
  return { changed, ...rendered };
}

function pointer(key: string, type: 'pointerdown' | 'pointerup' | 'pointercancel' | 'lostpointercapture', pointerType = 'touch', pointerId = 1) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, { pointerType: { value: pointerType }, pointerId: { value: pointerId }, button: { value: 0 } });
  fireEvent(screen.getByTestId(`counter-phone-key-${key}`), event);
  return event;
}
function compatibleClick(key: string, pointerType?: string) {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 });
  if (pointerType) Object.defineProperty(event, 'pointerType', { value: pointerType });
  fireEvent(screen.getByTestId(`counter-phone-key-${key}`), event);
}
function tap(key: string, pointerType = 'touch') {
  pointer(key, 'pointerdown', pointerType);
  pointer(key, 'pointerup', pointerType);
  compatibleClick(key, pointerType);
}

describe('電話鍵盤の実イベント経路', () => {
  it('touch は click を待たず押下時に1桁を採用する', () => {
    const { changed } = visit();
    const down = pointer('0', 'pointerdown');
    expect(changed).toHaveBeenCalledExactlyOnceWith('0');
    expect(down.defaultPrevented).toBe(true);
  });
  it('pointerdown → up → 互換clickでも1桁だけ、繰り返し数字も11桁落とさない', () => {
    const { changed } = visit();
    act(() => { for (const digit of '09011112222') tap(digit); });
    expect(changed).toHaveBeenCalledTimes(11);
    expect(changed).toHaveBeenLastCalledWith('09011112222');
    expect(screen.getByTestId('counter-phone-value').textContent).toBe('090-1111-2222');
  });
  it.each(['touch', 'pen'])('%sのcancel後に互換clickが来ても二重入力しない', pointerType => {
    const { changed } = visit();
    pointer('9', 'pointerdown', pointerType);
    pointer('9', 'pointercancel', pointerType);
    compatibleClick('9');
    expect(changed).toHaveBeenCalledExactlyOnceWith('9');
    tap('9', pointerType);
    expect(changed).toHaveBeenLastCalledWith('99');
    expect(changed).toHaveBeenCalledTimes(2);
  });
  it('互換clickのpointerTypeがない旧ブラウザでも二重入力しない', () => {
    const { changed } = visit();
    pointer('0', 'pointerdown'); pointer('0', 'pointerup'); compatibleClick('0');
    pointer('0', 'pointerdown'); pointer('0', 'pointerup'); compatibleClick('0');
    expect(changed.mock.calls.map(call => call[0])).toEqual(['0', '00']);
  });
  it('pointer捕捉を失っても次の同じpointerIdを拒まない', () => {
    const { changed } = visit();
    pointer('1', 'pointerdown'); pointer('1', 'lostpointercapture');
    tap('1');
    expect(changed.mock.calls.map(call => call[0])).toEqual(['1', '11']);
  });
  it('同じpointerdownの重複だけを除き、別の指の押下は落とさない', () => {
    const { changed } = visit();
    pointer('1', 'pointerdown', 'touch', 1); pointer('1', 'pointerdown', 'touch', 1);
    pointer('2', 'pointerdown', 'touch', 2);
    expect(changed.mock.calls.map(call => call[0])).toEqual(['1', '12']);
  });
  it('mouseは通常clickで1回、touchのcancel残りがあってもmouseの入力を捨てない', () => {
    const { changed } = visit();
    pointer('1', 'pointerdown'); pointer('1', 'pointercancel');
    pointer('1', 'pointerdown', 'mouse');
    expect(changed).toHaveBeenCalledTimes(1);
    pointer('1', 'pointerup', 'mouse'); compatibleClick('1', 'mouse');
    expect(changed.mock.calls.map(call => call[0])).toEqual(['1', '11']);
  });
  it('Enter/Space相当のdetail=0 clickはtouchの未消費印に関係なく1回ずつ入力する', () => {
    const { changed } = visit();
    pointer('1', 'pointerdown'); pointer('1', 'pointercancel');
    fireEvent.click(screen.getByTestId('counter-phone-key-1'), { detail: 0 });
    fireEvent.click(screen.getByTestId('counter-phone-key-1'), { detail: 0 });
    expect(changed.mock.calls.map(call => call[0])).toEqual(['1', '11', '111']);
  });
  it('削除・再入力、戻る・再開で最新番号を保つ', () => {
    const { changed } = visit();
    for (const digit of '09011112222') tap(digit);
    tap('back'); tap('back'); tap('3'); tap('3');
    expect(changed).toHaveBeenLastCalledWith('09011112233');
    fireEvent.click(screen.getByTestId('counter-phone-back'));
    fireEvent.click(screen.getByTestId('counter-row-phone'));
    expect(screen.getByTestId('counter-phone-value').textContent).toBe('090-1111-2233');
    fireEvent.click(screen.getByTestId('counter-phone-done'));
    expect(screen.queryByTestId('counter-phone-pad')).toBeNull();
    expect(screen.getByTestId('counter-row-phone-value').textContent).toBe('090-1111-2233');
  });
  it('数字の当たりだけは固定し、外側のスクロールや離席覆いの層を変えない', () => {
    visit();
    const pad = screen.getByTestId('counter-phone-pad');
    const key = screen.getByTestId('counter-phone-key-0');
    expect(pad.className).not.toContain('counter-sheet-up');
    expect(pad.className).toContain('z-10');
    expect(pad.className).toContain('overflow-y-auto');
    expect(key.style.touchAction).toBe('none');
    expect(key.style.transform).toBe('none');
    expect(screen.getByTestId('counter-phone-keys').className).toContain('max-w-[720px]');
  });
  it('入力済みの電話は従来の修正入口を保つ', () => {
    visit(); for (const digit of '09011112222') tap(digit);
    fireEvent.click(screen.getByTestId('counter-phone-back'));
    expect(screen.getByTestId('counter-row-phone').textContent).not.toContain('counterTablet.phone.entryHint');
    expect(screen.getByTestId('counter-row-phone-edit').textContent).toBe('counterTablet.confirm.edit');
  });
  it('空電話の行は橙の「未入力」＋「なくても進めます」、鍵盤には携帯電話可を出す（v3.2）', () => {
    visit(); fireEvent.click(screen.getByTestId('counter-phone-back'));
    const row = screen.getByTestId('counter-row-phone');
    expect(row.textContent).toContain('counterTablet.missing');
    expect(row.textContent).toContain('counterTablet.phone.missingHint');
    expect(screen.getByTestId('counter-row-phone-edit').getAttribute('aria-label')).toBe('counterTablet.phone.missingHint');
    fireEvent.click(screen.getByTestId('counter-row-phone-value'));
    expect(screen.getByTestId('counter-phone-pad')).toBeTruthy();
    expect(screen.getByTestId('counter-phone-entry-hint').textContent).toBe('counterTablet.phone.entryHint');
  });
});

/* 🔴 草稿 v3.2（大王 10-10「客人手动输入…极其难用」）: 「全部消す」・桁数は PC と同じ 9〜15・携帯の 11 桁は一行で頼む（止めない） */
describe('電話の鍵盤（v3.2）', () => {
  it('「全部消す」で空に戻る', () => {
    const { changed } = visit();
    for (const k of ['0', '9', '0', '1']) tap(k);
    tap('clear');
    expect(changed).toHaveBeenLastCalledWith('');
  });
  it('9 桁で「決定」が押せる（10〜11 桁でなくても灰色にしない）', () => {
    visit();
    for (const k of ['0', '4', '5', '1', '2', '3', '4', '5', '6']) tap(k);
    expect((screen.getByTestId('counter-phone-done') as HTMLButtonElement).disabled).toBe(false);
  });
  it('携帯が 10 桁のときだけ「あと 1 けた」を出し、それでも「決定」は押せる', () => {
    visit();
    for (const k of ['0', '9', '0', '1', '2', '3', '4', '5', '6', '7']) tap(k);
    expect(screen.getByTestId('counter-phone-hint').textContent).toBe('counterTablet.phone.mobileShort');
    expect((screen.getByTestId('counter-phone-done') as HTMLButtonElement).disabled).toBe(false);
    tap('8');
    expect(screen.queryByTestId('counter-phone-hint')).toBeNull();
  });

  it('🔴 削除キーを押したままにすると 0.5 秒後から 0.1 秒ごとに消し続け、離すと止まる（大王 10-16 D1）', () => {
    vi.useFakeTimers();
    try {
      const { changed } = visit();
      for (const d of '09012345678') tap(d);
      changed.mockClear();
      pointer('back', 'pointerdown');
      expect(changed.mock.calls.map(c => c[0])).toEqual(['0901234567']);
      act(() => { vi.advanceTimersByTime(499); });
      expect(changed).toHaveBeenCalledTimes(1);
      act(() => { vi.advanceTimersByTime(1 + 300); });
      expect(changed.mock.calls.map(c => c[0])).toEqual(['0901234567', '090123456', '09012345', '0901234']);
      pointer('back', 'pointerup');
      compatibleClick('back', 'touch');
      act(() => { vi.advanceTimersByTime(2000); });
      expect(changed).toHaveBeenCalledTimes(4);
    } finally { vi.useRealTimers(); }
  });

  it('長押しが取り消されても止まる（指がキーの外で離れた・OS が奪った）', () => {
    vi.useFakeTimers();
    try {
      const { changed } = visit();
      for (const d of '0901234') tap(d);
      changed.mockClear();
      pointer('back', 'pointerdown');
      pointer('back', 'pointercancel');
      act(() => { vi.advanceTimersByTime(2000); });
      expect(changed).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });

  it('長押し中に指がキーの外へ滑り出たら止まる（捕捉中は leave が来ないので座標で見る）', () => {
    vi.useFakeTimers();
    try {
      const { changed } = visit();
      for (const d of '09012345678') tap(d);
      changed.mockClear();
      const key = screen.getByTestId('counter-phone-key-back');
      key.getBoundingClientRect = () => ({ left: 100, top: 100, right: 200, bottom: 180, width: 100, height: 80, x: 100, y: 100, toJSON: () => ({}) });
      pointer('back', 'pointerdown');
      const move = (x: number, y: number) => {
        const event = new Event('pointermove', { bubbles: true, cancelable: true });
        Object.defineProperties(event, { pointerType: { value: 'touch' }, pointerId: { value: 1 }, clientX: { value: x }, clientY: { value: y } });
        fireEvent(key, event);
      };
      move(150, 140);
      act(() => { vi.advanceTimersByTime(600); });
      expect(changed).toHaveBeenCalledTimes(2);
      move(260, 140);
      act(() => { vi.advanceTimersByTime(2000); });
      expect(changed).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
  });
});
