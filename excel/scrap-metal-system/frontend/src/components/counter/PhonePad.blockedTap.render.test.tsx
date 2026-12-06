// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PhonePad } from './CounterFaces';
import { counterPhoneHintAfterTap } from '../../utils/counterFlow';

/** OCR iPad 流程改版 3-14: 灰色の「完了」を押したら予約の行で「番号がまだ足りません…」（行は足さない） */
vi.mock('../../i18n/useI18n', () => ({ useI18n: () => ({ t: (key: string) => key, lang: 'ja-JP', setLang: () => {} }) }));
afterEach(() => { cleanup(); });

function pad(initial = '') {
  const close = vi.fn();
  function Host() {
    const [v, setV] = useState(initial);
    return <PhonePad value={v} onChange={setV} onClose={close} />;
  }
  render(<Host />);
  return close;
}
const press = (keys: string) => { for (const k of keys) fireEvent.click(screen.getByTestId(`counter-phone-key-${k}`)); };
const hint = () => screen.queryByTestId('counter-phone-hint')?.textContent ?? null;

describe('灰色の「完了」を押したとき', () => {
  it('🔴 桁が足りないまま押すと一言出る・閉じない・次の数字で消える', () => {
    const close = pad();
    press('0462');
    expect(hint()).toBeNull();
    fireEvent.pointerDown(screen.getByTestId('counter-phone-done'));
    expect(hint()).toBe('counterTablet.phone.notEnough');
    expect(close).not.toHaveBeenCalled();
    press('2');
    expect(hint()).toBeNull();
  });
  it('🔴 押せるときに押しても一言は出ない', () => {
    pad('0462123456');
    fireEvent.pointerDown(screen.getByTestId('counter-phone-done'));
    expect(hint()).toBeNull();
  });
  it('純関数: 携帯の「あと 1 けた」が先・値が変われば消える', () => {
    expect(counterPhoneHintAfterTap('0901234567', '0901234567')).toBe('counterTablet.phone.mobileShort');
    expect(counterPhoneHintAfterTap('046', '046')).toBe('counterTablet.phone.notEnough');
    expect(counterPhoneHintAfterTap('', '')).toBe('counterTablet.phone.notEnough');
    expect(counterPhoneHintAfterTap('0462', '046')).toBeNull();
    expect(counterPhoneHintAfterTap('046', null)).toBeNull();
    expect(counterPhoneHintAfterTap('0462123456', '0462123456')).toBeNull();
  });
});
