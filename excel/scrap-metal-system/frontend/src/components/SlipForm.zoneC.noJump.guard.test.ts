import { describe, expect, it } from 'vitest';
import slipFormSource from './SlipForm.tsx?raw';
import { codeOnly } from '../utils/testing/sourceGuards';

/**
 * 🔴 最高指示 111（大王 2026-10-23）: 画面が出た後、提示や釦が出入りしても他の物を動かさない・大きさを変えない。
 * 開単の区 C の主釦の枠（`entry-zone-c__main`）は高さが決まっている。受付中にここへ釦を<b>足す</b>と主釦が潰れる
 * （10-16 の「画面を見る」がそうした）。受付中の釦は受付条が主釦の位置へ「置き換えとして」出す（zone-trio）。
 */
function zoneMain(code: string): string {
  const start = code.indexOf('entry-zone-c__main max-md:w-full');
  expect(start, '区 C の主釦の枠が見つかる（母数）').toBeGreaterThan(0);
  const end = code.indexOf('ipad-bypass-entry-mobile', start);
  expect(end, '枠の終わり（手機の入口）が見つかる').toBeGreaterThan(start);
  const slice = code.slice(start, end);
  expect(slice).toContain('setCounterPrimaryHost');
  expect(slice).toContain('<CounterHandoffButton');
  return slice;
}

describe('区 C の主釦の枠に受付中の釦を足さない', () => {
  it('「画面を見る」は主釦の枠の中に居ない', () => {
    const main = zoneMain(codeOnly(slipFormSource));
    expect(main).not.toContain('WatchOcrScreenButton');
  });
});
