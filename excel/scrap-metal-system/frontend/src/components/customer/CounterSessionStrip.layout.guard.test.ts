import { describe, it, expect } from 'vitest';
import stripSource from './CounterSessionStrip.tsx?raw';
import slipFormSource from '../SlipForm.tsx?raw';

/**
 * 🔴 受付条の説明文（見出し・証件の引き当て・宛先）が<b>1 文字 1 行の縦書き</b>に潰れない
 * （大王の実物スクショ 2026-09-25: 取消の確認を開いた状態で、説明の列が 2〜3 字幅・帯が 100px 超）。
 *
 * <p>原因は説明の箱の <code>min-w-0 flex-1</code>。<code>flex-1</code> は
 * <code>flex-basis: 0%</code> なので、折り返し（flex-wrap）の判定では<b>幅 0 の箱</b>として扱われ、
 * 釦が何個並ぼうが<b>決して次の行へ送られない</b>。<code>min-w-0</code> が最小幅の下限まで外すので、
 * 釦が取った残り（実測 1px）へ押し込まれて縦書きになる。
 * 実測（帯の幅を 320〜1800px で 10px 刻み）: 900〜1010px と 1050〜1160px で説明の幅 1〜111px・高さ最大 864px。
 * 1280px 幅の PC で帯がちょうどこの帯域に入る。</p>
 *
 * <p>jsdom は配置を計算しないので、描画テストでは見えない。ここでは class の形を固定する:
 * 説明の箱は<b>0 でない基準幅（flex-basis）と最小幅</b>を持つこと。
 * 置けないときは箱ごと次の行へ回る（縮んで縦書きにはならない）。</p>
 */
const bodyClass = (() => {
  const m = stripSource.match(/<div className="([^"]*)"[^>]*>\s*<p className="[^"]*" data-testid="counter-strip-title"/);
  return m?.[1] ?? null;
})();

describe('🔴 受付条の説明文は縦書きに潰れない', () => {
  it('説明の箱を見つけられる（見つからなければ守衛が死んでいる）', () => {
    expect(bodyClass, '見出し counter-strip-title の親 div が見つからない').not.toBeNull();
  });

  it('基準幅 0 の flex-1 を使わない —— 折り返しの判定で幅 0 扱いになり、次の行へ送られない', () => {
    const tokens = bodyClass!.split(/\s+/);
    expect(tokens).not.toContain('flex-1');
    // basis は 0 でない長さで持つ（flex-[1_1_<len>] か basis-[<len>]）
    const basis = tokens.find((c) => /^flex-\[1_1_(?!0(?:%|px)?\])[^\]]+\]$/.test(c) || /^basis-\[(?!0)[^\]]+\]$/.test(c));
    expect(basis, `0 でない基準幅が無い: ${bodyClass}`).toBeTruthy();
  });

  it('最小幅を 0 まで外さない —— min-w-0 だと残り 1px へ押し込まれて 1 文字 1 行になる', () => {
    const tokens = bodyClass!.split(/\s+/);
    expect(tokens).not.toContain('min-w-0');
    const minW = tokens.find((c) => /^min-w-\[(?!0)[^\]]+\]$/.test(c));
    expect(minW, `最小幅が無い: ${bodyClass}`).toBeTruthy();
  });
});

describe('🔴 開単頁の受付操作の箱（縦）へ移った説明が、高さ 320px・顧客名欄の押し潰しにならない（2026-10-10 実測）', () => {
  const hostClass = slipFormSource.match(/ref=\{setCounterActionsHost\} className="([^"]*)"/)?.[1] ?? null;
  it('受付操作の箱を見つけられる', () => {
    expect(hostClass).not.toBeNull();
  });
  it('縦の箱では子の基準幅を auto に戻す（flex-[1_1_20rem] がそのまま高さになるのを防ぐ）', () => {
    expect(hostClass!.split(/\s+/)).toContain('[&>*]:basis-auto');
  });
  it('子の幅に上限を置き、長い案内は折り返す（顧客名欄を押し潰さない）', () => {
    expect(hostClass!.split(/\s+/).some(c => /^\[&>\*\]:max-w-\[[^\]]+\]$/.test(c))).toBe(true);
  });
});
