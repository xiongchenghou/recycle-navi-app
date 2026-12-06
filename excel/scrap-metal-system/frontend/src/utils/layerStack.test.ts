import { beforeEach, describe, expect, it } from 'vitest';
import {
  isTopLayer,
  layerTokens,
  popLayer,
  pushLayer,
  resetLayerStack,
  topLayer,
} from './layerStack';

beforeEach(() => resetLayerStack());

describe('重なっている層の帳簿', () => {
  it('何も開いていなければ最前面は無い', () => {
    expect(topLayer()).toBeNull();
    expect(isTopLayer('a')).toBe(false);
  });

  it('後から開いた層が最前面になる', () => {
    pushLayer('history:slip');
    expect(isTopLayer('history:slip')).toBe(true);

    pushLayer('history:customer');
    expect(topLayer()).toBe('history:customer');
    // 奥の層は「自分が最前面か」に false と答える＝Escape を受け取らない
    expect(isTopLayer('history:slip')).toBe(false);
  });

  it('閉じた層を外すと、その 1 つ下が最前面に戻る', () => {
    pushLayer('history:slip');
    pushLayer('history:customer');
    popLayer('history:customer');
    expect(topLayer()).toBe('history:slip');
  });

  it('真ん中の層だけが閉じても、上下の並びは崩れない', () => {
    pushLayer('a');
    pushLayer('b');
    pushLayer('c');
    popLayer('b');
    expect(layerTokens()).toEqual(['a', 'c']);
    expect(topLayer()).toBe('c');
  });

  it('同じ層を二重に積まない（StrictMode の二度掛けで順序が壊れないこと）', () => {
    pushLayer('a');
    pushLayer('b');
    pushLayer('a');
    expect(layerTokens()).toEqual(['a', 'b']);
    expect(topLayer()).toBe('b');
  });

  it('開いていない層を外しても何も起きない', () => {
    pushLayer('a');
    popLayer('zzz');
    expect(layerTokens()).toEqual(['a']);
  });

  it('外へ渡す並びは控えであって、書き換えても帳簿は動かない', () => {
    pushLayer('a');
    (layerTokens() as string[]).push('b');
    expect(layerTokens()).toEqual(['a']);
  });
});
