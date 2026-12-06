import { describe, it, expect } from 'vitest';
import { hasHistoryToGoBack, decideBackAction } from './backNavigation';

describe('hasHistoryToGoBack: アプリ内に戻り先が在るか', () => {
  it('最初の画面（idx 0）には戻り先が無い', () => {
    expect(hasHistoryToGoBack({ idx: 0 })).toBe(false);
  });

  it('2 枚目以降（idx 1 以上）には戻り先が在る', () => {
    expect(hasHistoryToGoBack({ idx: 1 })).toBe(true);
    expect(hasHistoryToGoBack({ idx: 7 })).toBe(true);
  });

  it('state が無い / idx が無い場合は「無い」側へ倒す', () => {
    expect(hasHistoryToGoBack(null)).toBe(false);
    expect(hasHistoryToGoBack(undefined)).toBe(false);
    expect(hasHistoryToGoBack({})).toBe(false);
  });

  it('idx が数値でなければ「無い」側（他所が pushState を混ぜて壊した場合）', () => {
    expect(hasHistoryToGoBack({ idx: '3' })).toBe(false);
    expect(hasHistoryToGoBack({ idx: null })).toBe(false);
    expect(hasHistoryToGoBack({ idx: {} })).toBe(false);
  });

  it('NaN / Infinity は「無い」側', () => {
    expect(hasHistoryToGoBack({ idx: NaN })).toBe(false);
    expect(hasHistoryToGoBack({ idx: Infinity })).toBe(false);
  });

  it('負の idx は「無い」側（ありえないが、外へ飛ばさないほうへ倒す）', () => {
    expect(hasHistoryToGoBack({ idx: -1 })).toBe(false);
  });
});

describe('decideBackAction: 押したときの行き先', () => {
  it('戻り先が在れば 1 つ戻る', () => {
    expect(decideBackAction({ idx: 3 })).toEqual({ kind: 'history' });
  });

  it('⚠️ 戻り先が無いときは首頁へ — ここで history を選ぶとアプリの外へ出る', () => {
    expect(decideBackAction({ idx: 0 })).toEqual({ kind: 'home' });
    expect(decideBackAction(null)).toEqual({ kind: 'home' });
  });

  it('⚠️ どんな入力でも「何もしない」は返さない — ボタンは常に押せる', () => {
    // 大王の裁定「照旧显示，没上一页就回首页」。
    // 「出したり出さなかったり」が不満の本体だったので、無反応も同罪。
    for (const s of [null, undefined, {}, { idx: 0 }, { idx: 5 }, { idx: 'x' }]) {
      expect(['history', 'home']).toContain(decideBackAction(s as never).kind);
    }
  });
});
