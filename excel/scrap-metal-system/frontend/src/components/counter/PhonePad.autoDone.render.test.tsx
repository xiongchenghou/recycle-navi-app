// @vitest-environment jsdom
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PhonePad } from './CounterFaces';
import { counterPhoneAutoDone, PHONE_AUTO_DONE_MS } from '../../utils/counterFlow';

/** G1（裁定 185 ④）: 携帯 070/080/090 の 11 桁を打ち終えたら「決定」なしで戻る */
vi.mock('../../i18n/useI18n', () => ({ useI18n: () => ({ t: (key: string) => key, lang: 'ja-JP', setLang: () => {} }) }));
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

function pad(initial = '', onSkip?: () => void) {
  const close = vi.fn();
  function Host() {
    const [v, setV] = useState(initial);
    return <PhonePad value={v} onChange={setV} onClose={close} onSkip={onSkip} />;
  }
  render(<Host />);
  return close;
}
const press = (keys: string) => { for (const k of keys) fireEvent.click(screen.getByTestId(`counter-phone-key-${k}`)); };
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

describe('G1 携帯 11 桁で自動確定', () => {
  it('090 の 11 桁を打つと ✓ を出し、0.6 秒後に閉じる', () => {
    const close = pad();
    press('0901234567');
    expect(screen.queryByTestId('counter-phone-auto-done')).toBeNull();
    press('8');
    expect(screen.getByTestId('counter-phone-auto-done')).toBeTruthy();
    wait(PHONE_AUTO_DONE_MS - 1);
    expect(close).not.toHaveBeenCalled();
    wait(1);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('待つ間に ⌫ を押したら閉じない', () => {
    const close = pad();
    press('09012345678');
    wait(300);
    fireEvent.click(screen.getByTestId('counter-phone-key-back'));
    wait(PHONE_AUTO_DONE_MS * 2);
    expect(close).not.toHaveBeenCalled();
    expect(screen.queryByTestId('counter-phone-auto-done')).toBeNull();
  });

  it('開いた時点で 11 桁が入っていても勝手に閉じない（直しに来た客）', () => {
    const close = pad('09012345678');
    wait(PHONE_AUTO_DONE_MS * 2);
    expect(close).not.toHaveBeenCalled();
  });

  it('固定電話の 10 桁・050 の 11 桁は「決定」を押す', () => {
    expect(counterPhoneAutoDone('0312345678')).toBe(false);
    expect(counterPhoneAutoDone('05012345678')).toBe(false);
    expect(counterPhoneAutoDone('080-1234-5678')).toBe(true);
    expect(counterPhoneAutoDone('070123456789')).toBe(false);
    const close = pad();
    press('0312345678');
    wait(PHONE_AUTO_DONE_MS * 2);
    expect(close).not.toHaveBeenCalled();
  });

  it('🔴 待つ間に「電話がない・とばす」を押したら自動では閉じない（説明の頁に留まる・押したのは客）', () => {
    const skip = vi.fn();
    const close = pad('', skip);
    press('09012345678');
    expect(screen.getByTestId('counter-phone-auto-done')).toBeTruthy();
    wait(300);
    fireEvent.click(screen.getByTestId('counter-phone-skip'));
    wait(PHONE_AUTO_DONE_MS * 2);
    expect(close).not.toHaveBeenCalled();
    expect(skip).not.toHaveBeenCalled();
    expect(screen.getByTestId('counter-phone-skip-notice')).toBeTruthy();
  });
});
