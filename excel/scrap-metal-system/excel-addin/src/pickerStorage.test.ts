import { describe, it, expect } from 'vitest';
import { scopeStorage, bookPrefix } from './pickerStorage';

function fakeLs() {
  const m = new Map<string, string>();
  return {
    m,
    ls: {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, String(v)),
      removeItem: (k: string) => void m.delete(k),
    } as unknown as Storage,
  };
}

describe('scopeStorage（商品選択の本機設定をブックごとに・鍵はメモリだけ）', () => {
  it('鍵（auth_token / auth_operator）は本機に書かない', () => {
    const { m, ls } = fakeLs();
    scopeStorage(ls, 'DEV-A');
    ls.setItem('auth_token', 'x');
    ls.setItem('auth_operator', '{}');
    expect(ls.getItem('auth_token')).toBe('x');
    expect([...m.keys()]).toEqual([]);
    ls.removeItem('auth_token');
    expect(ls.getItem('auth_token')).toBeNull();
  });
  it('それ以外はブックの印を前に付けて置く（2 本のブックが混ざらない）', () => {
    const a = fakeLs(); const b = fakeLs();
    // 同じ本物の localStorage を 2 本のブックが共有している状況
    const shared = new Map<string, string>();
    for (const f of [a, b]) {
      (f.ls as any).getItem = (k: string) => shared.get(k) ?? null;
      (f.ls as any).setItem = (k: string, v: string) => void shared.set(k, v);
      (f.ls as any).removeItem = (k: string) => void shared.delete(k);
    }
    scopeStorage(a.ls, 'DEV-A');
    scopeStorage(b.ls, 'DEV-B');
    a.ls.setItem('layout-settings', 'A');
    b.ls.setItem('layout-settings', 'B');
    expect(a.ls.getItem('layout-settings')).toBe('A');
    expect(b.ls.getItem('layout-settings')).toBe('B');
    expect(shared.get(`${bookPrefix('DEV-A')}layout-settings`)).toBe('A');
    a.ls.removeItem('layout-settings');
    expect(b.ls.getItem('layout-settings')).toBe('B');
  });
  it('ブックが分からないとき（印なし）は前の共用の鍵のまま', () => {
    const { m, ls } = fakeLs();
    scopeStorage(ls, '');
    ls.setItem('layout-settings', 'S');
    expect(m.get('layout-settings')).toBe('S');
  });
  it('印に使えない文字は潰す（鍵の区切りと混ざらない）', () => {
    expect(bookPrefix('a:b c')).toBe('xl.wb.a_b_c:');
  });
});

/**
 * 本物のブラウザ（Mac Excel の WebKit・Windows の Edge WebView2 も同じ仕様）の Storage を真似る。
 * Storage は「名前付きプロパティ」を持つ: defineProperty(localStorage, 'getItem', …) は方法を差し替えず、
 * 'getItem' という名前のデータを 1 件保存して終わる（WebIDL legacy platform object の [[DefineOwnProperty]]）。
 * 11-18 実機: Excel の本機に getItem/setItem/removeItem の 3 件が残り、選品窓の鍵は前置き無しで書かれていた。
 */
class WebStorage {
  [k: string]: unknown;
}
function browserLs() {
  const m = new Map<string, string>();
  const proto = {
    getItem(this: unknown, k: string) { return m.get(String(k)) ?? null; },
    setItem(this: unknown, k: string, v: string) { m.set(String(k), String(v)); },
    removeItem(this: unknown, k: string) { m.delete(String(k)); },
    key(this: unknown, i: number) { return [...m.keys()][i] ?? null; },
    get length() { return m.size; },
  };
  Object.setPrototypeOf(proto, WebStorage.prototype);
  const target = Object.create(proto) as Storage;
  const ls = new Proxy(target, {
    defineProperty(_t, p, d) { if (typeof p === 'string') { m.set(p, String(d.value)); return true; } return false; },
    set(_t, p, v) { if (typeof p === 'string') { m.set(p, String(v)); return true; } return false; },
  });
  return { m, ls, proto };
}

describe('本物のブラウザの Storage でも差し替わる（11-18 実機で効いていなかった）', () => {
  it('🔴 前置きを付けて書き、読み戻せる。getItem などの名前のデータを作らない', () => {
    const { m, ls } = browserLs();
    scopeStorage(ls, 'BOOK-A');
    ls.setItem('jinwa:product-selector:prefs:xlop2', '{"headerColors":{"アルミ":"red"}}');
    expect([...m.keys()]).toEqual([`${bookPrefix('BOOK-A')}jinwa:product-selector:prefs:xlop2`]);
    expect(ls.getItem('jinwa:product-selector:prefs:xlop2')).toBe('{"headerColors":{"アルミ":"red"}}');
    ls.removeItem('jinwa:product-selector:prefs:xlop2');
    expect(m.size).toBe(0);
  });
  it('🔴 鍵（auth_token / auth_operator）は本機に書かない', () => {
    const { m, ls } = browserLs();
    scopeStorage(ls, 'BOOK-A');
    ls.setItem('auth_token', 't');
    ls.setItem('auth_operator', '{}');
    expect(m.size).toBe(0);
    expect(ls.getItem('auth_token')).toBe('t');
  });
  it('🔴 前の版が残した getItem / setItem / removeItem の 3 件を片付ける', () => {
    const { m, ls } = browserLs();
    m.set('getItem', 'x'); m.set('setItem', 'x'); m.set('removeItem', 'x'); m.set('other', 'keep');
    scopeStorage(ls, 'BOOK-A');
    expect([...m.keys()]).toEqual(['other']);
  });
  it('🔴 前の版が本機に書いてしまった auth_token / auth_operator を消す（鍵は本機に残さない）', () => {
    const { m, ls } = browserLs();
    m.set('auth_token', 'old'); m.set('auth_operator', '{}');
    scopeStorage(ls, 'BOOK-A');
    expect(m.has('auth_token')).toBe(false);
    expect(m.has('auth_operator')).toBe(false);
    expect(ls.getItem('auth_token')).toBeNull();
  });
  it('同じ Storage の型の別の入れ物（sessionStorage）には効かない', () => {
    const a = browserLs();
    const other = Object.create(a.proto) as Storage;
    scopeStorage(a.ls, 'BOOK-A');
    other.setItem('k', 'v');
    expect(a.m.get('k')).toBe('v');
  });
});
