import { describe, expect, it } from 'vitest';
import { bookKey, loadForBook } from './bookStore';

/** 本物と同じ挙動の小さな保存（getItem は無ければ null） */
function mem() {
  const m = new Map<string, string>();
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

describe('ブックごとのブラウザ保存（11-18 同じ Mac で 2 冊開くと、2 冊目が 1 冊目の標签を戻した）', () => {
  it('🔴 端末ID ごとに別の鍵（2 冊は混ざらない）', () => {
    expect(bookKey('xl.tabs', 'A1')).toBe('xl.tabs@A1');
    expect(bookKey('xl.tabs', 'B2')).not.toBe(bookKey('xl.tabs', 'A1'));
  });
  it('端末ID が分からない時は前の共用の鍵（動きは前と同じ）', () => {
    expect(bookKey('xl.tabs', '')).toBe('xl.tabs');
  });
  it('🔴 1 冊目の分は 2 冊目に出ない', () => {
    const s = mem();
    s.setItem('xl.tabs@A1', JSON.stringify([{ n: 1 }]));
    expect(loadForBook(s, 'xl.tabs', 'B2', [])).toEqual([]);
    expect(loadForBook(s, 'xl.tabs', 'A1', [])).toEqual([{ n: 1 }]);
  });
  it('前の版の共用の分は、最初に開いた 1 冊だけが引き取る（引き取ったら共用の鍵は消す）', () => {
    const s = mem();
    s.setItem('xl.tabs', JSON.stringify([{ n: 9 }]));
    expect(loadForBook(s, 'xl.tabs', 'A1', [])).toEqual([{ n: 9 }]);
    expect(s.m.has('xl.tabs')).toBe(false);
    expect(s.m.get('xl.tabs@A1')).toBe(JSON.stringify([{ n: 9 }]));
    expect(loadForBook(s, 'xl.tabs', 'B2', [])).toEqual([]);
  });
  it('壊れた値・保存が使えない時は fallback（画面は止めない）', () => {
    const s = mem();
    s.setItem('xl.tabs@A1', '{壊');
    expect(loadForBook(s, 'xl.tabs', 'A1', [])).toEqual([]);
    const bad = { getItem: () => { throw new Error('x'); }, setItem: () => { throw new Error('x'); }, removeItem: () => { throw new Error('x'); } };
    expect(loadForBook(bad, 'xl.tabs', 'A1', [])).toEqual([]);
  });
});
