// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { focusQuietly, isQuietFocus } from './quietFocus';

describe('focusQuietly', () => {
  it('focus の中でだけ静かな焦点と分かる', () => {
    const el = document.createElement('input');
    document.body.appendChild(el);
    let seen: boolean | null = null;
    el.addEventListener('focus', () => { seen = isQuietFocus(el); });
    focusQuietly(el);
    expect(seen).toBe(true);
    expect(isQuietFocus(el)).toBe(false);
    el.blur();
    el.focus();
    expect(seen).toBe(false);
    el.remove();
  });
  it('別の欄は静かな焦点ではない', () => {
    const a = document.createElement('input');
    const b = document.createElement('input');
    document.body.append(a, b);
    let seenB: boolean | null = null;
    a.addEventListener('focus', () => { b.focus(); });
    b.addEventListener('focus', () => { seenB = isQuietFocus(b); });
    focusQuietly(a);
    expect(seenB).toBe(false);
    a.remove(); b.remove();
  });
});
