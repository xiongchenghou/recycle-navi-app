// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PhonePad } from './CounterFaces';

/** 090・080・070 の近道（大王 2026-12-21）: 空のときだけ番号の行に浮き、行は増えない */
vi.mock('../../i18n/useI18n', () => ({ useI18n: () => ({ t: (key: string) => key, lang: 'ja-JP', setLang: () => {} }) }));
afterEach(cleanup);

function pad(initial = '', titleKey?: 'counterTablet.companySummary.phone') {
  const changed = vi.fn();
  function Host() {
    const [v, setV] = useState(initial);
    return <PhonePad value={v} onChange={x => { changed(x); setV(x); }} onClose={vi.fn()} titleKey={titleKey} />;
  }
  render(<Host />);
  return changed;
}
const tap = (id: string) => fireEvent.click(screen.getByTestId(id));

describe('携帯の頭 3 桁', () => {
  it.each(['090', '080', '070'])('%s を 1 回で入れ、続けて打てる。入ったら近道は消える', prefix => {
    const changed = pad();
    tap(`counter-phone-prefix-${prefix}`);
    expect(changed).toHaveBeenLastCalledWith(prefix);
    expect(screen.queryByTestId('counter-phone-prefixes')).toBeNull();
    tap('counter-phone-key-1');
    expect(changed).toHaveBeenLastCalledWith(`${prefix}1`);
  });

  it('全部消すと近道が戻る', () => {
    pad();
    tap('counter-phone-prefix-090');
    tap('counter-phone-key-clear');
    expect(screen.getByTestId('counter-phone-prefixes').className).toContain('absolute');
  });

  it('番号が入っている・会社の電話には出さない', () => {
    pad('0312345678');
    expect(screen.queryByTestId('counter-phone-prefixes')).toBeNull();
    cleanup();
    pad('', 'counterTablet.companySummary.phone');
    expect(screen.queryByTestId('counter-phone-prefixes')).toBeNull();
  });

  it('連打しても 2 回入らない', () => {
    const changed = pad();
    const b = screen.getByTestId('counter-phone-prefix-090');
    b.click(); b.click();
    expect(changed.mock.calls.map(c => c[0])).toEqual(['090']);
  });
});
