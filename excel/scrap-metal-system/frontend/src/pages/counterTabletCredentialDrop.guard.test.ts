import { describe, expect, it } from 'vitest';
import source from './CounterTabletPage.tsx?raw';

/**
 * 🔴 資格が断られたら（営業終了・0 時の自動終了・無効化）、<b>待機中でも接客中でも</b>今日のコードの面へ戻る
 * （V123・BOARD #66）。2026-09-27 の浏览器実測で、接客中の輪詢だけが 401 を握り潰し、
 * 客の画面を出したまま 401 を叩き続けていた。
 */
describe('CounterTabletPage — 資格が断られたときの始末', () => {
  const calls = source.match(/dropCredential\(\);/g) ?? [];

  it('待機の輪詢と接客中の輪詢の両方が同じ始末（dropCredential）を呼ぶ', () => {
    expect(calls.length).toBeGreaterThanOrEqual(2);
  });

  it('接客中の輪詢の catch が資格の拒否を見分ける', () => {
    const loop = source.slice(source.indexOf('await fetchCurrentCounterSession('));
    const catchBlock = loop.slice(loop.indexOf('} catch (err) {'), loop.indexOf('decideCounterSessionPoll('));
    expect(catchBlock).toContain('isCounterCredentialRejected(err)');
    expect(catchBlock).toContain('dropCredential()');
  });

  it('始末は資格・端末名・回の種類・受付を全部片付ける', () => {
    const body = source.slice(source.indexOf('const dropCredential = () => {'));
    const fn = body.slice(0, body.indexOf('};'));
    for (const piece of ['clearCounterCredential()', 'setCredential(null)', 'setDeviceName(null)', 'setShiftMode(null)', 'setSession(null)']) {
      expect(fn).toContain(piece);
    }
  });
});
