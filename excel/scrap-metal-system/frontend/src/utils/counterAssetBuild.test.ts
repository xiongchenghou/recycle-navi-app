import { describe, it, expect } from 'vitest';
import { entryAssetOf, forcedReloadPending, isCounterBuildSwapNight, newerBuildAvailable, runningEntryAsset, shouldSwapCounterBuild } from './counterAssetBuild';
import tabletSource from '../pages/CounterTabletPage.tsx?raw';

describe('entryAssetOf —— 配られた index.html から入口を取る', () => {
  it('陽性対照: 実際の index.html の形から取れる', () => {
    const html = '<!doctype html><html><head>'
      + '<script type="module" crossorigin src="/assets/index-DFp7PKa4.js"></script>'
      + '<link rel="stylesheet" href="/assets/index-h4YzN3EI.css"></head><body></body></html>';
    expect(entryAssetOf(html)).toBe('index-DFp7PKa4.js');
  });

  it('入口が無い文字列では null（開発サーバ・取得失敗）', () => {
    expect(entryAssetOf('<html><body>nothing</body></html>')).toBeNull();
    expect(entryAssetOf('')).toBeNull();
    expect(entryAssetOf(null)).toBeNull();
    expect(entryAssetOf(undefined)).toBeNull();
  });

  it('CSS の入口を取り違えない', () => {
    expect(entryAssetOf('<link href="/assets/index-h4YzN3EI.css">')).toBeNull();
  });
});

describe('runningEntryAsset —— いま動いている入口', () => {
  const docWith = (html: string | null) => ({
    querySelector: () => (html === null ? null : { getAttribute: () => html }),
  }) as unknown as Document;

  it('陽性対照: 走っている script から取れる', () => {
    expect(runningEntryAsset(docWith('/assets/index-B-q5P818.js'))).toBe('index-B-q5P818.js');
  });

  it('script が無ければ null（開発サーバでは入れ替えない側へ倒れる）', () => {
    expect(runningEntryAsset(docWith(null))).toBeNull();
  });
});

/** 2026-10-26 12:00 JST / 22:00 JST / 05:59 JST / 06:00 JST / 19:59 JST / 20:00 JST */
const NOON = new Date('2026-10-26T03:00:00Z');
const NIGHT = new Date('2026-10-26T13:00:00Z');

describe('shouldSwapCounterBuild —— 🔴 客が居るあいだは絶対に入れ替えない', () => {
  const A = 'index-AAAAAAAA.js';
  const B = 'index-BBBBBBBB.js';

  it('🔴 受付を抱えていれば、版が違っても入れ替えない（客の入力が消える）', () => {
    expect(shouldSwapCounterBuild({ running: A, latest: B, hasSession: true, soundArmed: false, now: NOON })).toBe(false);
  });

  it('受付が無く、版が違えば入れ替える', () => {
    expect(shouldSwapCounterBuild({ running: A, latest: B, hasSession: false, soundArmed: false, now: NOON })).toBe(true);
  });

  it('同じ版なら何もしない（読み込み直しの輪に入らない）', () => {
    expect(shouldSwapCounterBuild({ running: A, latest: A, hasSession: false, soundArmed: false, now: NOON })).toBe(false);
  });

  it('🔴 どちらかが判らなければ入れ替えない（迷ったら触らない側へ倒す）', () => {
    expect(shouldSwapCounterBuild({ running: null, latest: B, hasSession: false, soundArmed: false, now: NOON })).toBe(false);
    expect(shouldSwapCounterBuild({ running: A, latest: null, hasSession: false, soundArmed: false, now: NOON })).toBe(false);
    expect(shouldSwapCounterBuild({ running: null, latest: null, hasSession: false, soundArmed: false, now: NOON })).toBe(false);
  });
});

describe('🔴 音の鳴る iPad は営業中に入れ替えない（大王 2026-10-27・本番 10-26 は配るたびに最初の客の P03 が無音）', () => {
  const A = 'index-AAAAAAAA.js';
  const B = 'index-BBBBBBBB.js';

  it('🔴 鳴らせる端末は昼に新しい版が出ても読み込み直さない', () => {
    expect(shouldSwapCounterBuild({ running: A, latest: B, hasSession: false, soundArmed: true, now: NOON })).toBe(false);
  });

  it('鳴らせる端末も夜なら入れ替える', () => {
    expect(shouldSwapCounterBuild({ running: A, latest: B, hasSession: false, soundArmed: true, now: NIGHT })).toBe(true);
  });

  it('まだ鳴らせない端末は昼でも入れ替える（読み込み直しても失う物が無い）', () => {
    expect(shouldSwapCounterBuild({ running: A, latest: B, hasSession: false, soundArmed: false, now: NOON })).toBe(true);
  });

  it('PC の「いま更新」は昼でも・版が同じでも入れ替える', () => {
    expect(shouldSwapCounterBuild({ running: A, latest: A, hasSession: false, soundArmed: true, now: NOON, forced: true })).toBe(true);
    expect(shouldSwapCounterBuild({ running: null, latest: null, hasSession: false, soundArmed: true, now: NOON, forced: true })).toBe(true);
  });

  it('🔴 「いま更新」でも客が居れば入れ替えない', () => {
    expect(shouldSwapCounterBuild({ running: A, latest: B, hasSession: true, soundArmed: true, now: NIGHT, forced: true })).toBe(false);
  });

  it('夜でも同じ版なら何もしない', () => {
    expect(shouldSwapCounterBuild({ running: A, latest: A, hasSession: false, soundArmed: true, now: NIGHT })).toBe(false);
  });
});

describe('isCounterBuildSwapNight —— 日本時間 20:00〜翌 5:59', () => {
  it('境目', () => {
    expect(isCounterBuildSwapNight(new Date('2026-10-26T10:59:00Z'))).toBe(false); // 19:59 JST
    expect(isCounterBuildSwapNight(new Date('2026-10-26T11:00:00Z'))).toBe(true);  // 20:00 JST
    expect(isCounterBuildSwapNight(new Date('2026-10-26T15:00:00Z'))).toBe(true);  // 00:00 JST
    expect(isCounterBuildSwapNight(new Date('2026-10-26T20:59:00Z'))).toBe(true);  // 05:59 JST
    expect(isCounterBuildSwapNight(new Date('2026-10-26T21:00:00Z'))).toBe(false); // 06:00 JST
  });
});

describe('forcedReloadPending —— 同じ依頼で読み込み直しの輪に入らない', () => {
  it('新しい依頼は果たす・果たした依頼は無視・依頼が無ければ何もしない', () => {
    expect(forcedReloadPending('r1', null)).toBe(true);
    expect(forcedReloadPending('r2', 'r1')).toBe(true);
    expect(forcedReloadPending('r1', 'r1')).toBe(false);
    expect(forcedReloadPending(null, 'r1')).toBe(false);
    expect(forcedReloadPending('', null)).toBe(false);
  });
});

describe('🔴 接線を固定する（この画面には描画テストが無い）', () => {
  it('入れ替えの判断は純関数を通す', () => {
    expect(tabletSource).toContain('shouldSwapCounterBuild(');
  });

  it('🔴 受付を抱えているかを渡している（渡し忘れると客の入力を消す）', () => {
    expect(tabletSource).toMatch(/hasSession:\s*session\s*!=\s*null/);
  });

  it('🔴 音を鳴らせるかと PC の「いま更新」を入れ替えの判断へ渡している（渡し忘れると昼に読み込み直して最初の客が無音）', () => {
    const call = /shouldSwapCounterBuild\(\{([^}]*)\}\)/.exec(tabletSource)?.[1] ?? '';
    expect(call.length).toBeGreaterThan(20);
    expect(call).toMatch(/soundArmed/);
    expect(call).toMatch(/now:/);
    expect(call).toMatch(/forced/);
  });

  it('🔴 「いま更新」は果たした番号を sessionStorage に残してから読み込み直す（同じ依頼で輪に入らない）', () => {
    expect(tabletSource).toContain('forcedReloadPending(');
    expect(tabletSource).toMatch(/sessionStorage\.setItem\(COUNTER_FORCED_RELOAD_DONE_KEY/);
  });

  it('陽性対照: 読み込み直しそのものを撃つ経路が在る', () => {
    expect(tabletSource).toContain('location.reload()');
  });

  it('🔴 /counter-agent/poll には版を載せていない（別窓の改動と撞らない約束）', () => {
    // 版の出どころは配られた index.html そのもの。後端を通すと
    // 「前端だけ配った便」で嘘をつく（2026-09-19 に実際に起きた形）
    expect(tabletSource).not.toMatch(/poll[^\n]*buildId|buildId[^\n]*poll/);
  });
});

describe('新しい版が配られているか（PC の開単頁・2026-09-19）', () => {
  it('入口の名前が違えば在る', () => {
    expect(newerBuildAvailable('index-AAA.js', 'index-BBB.js')).toBe(true);
  });

  it('同じなら無い', () => {
    expect(newerBuildAvailable('index-AAA.js', 'index-AAA.js')).toBe(false);
  });

  it('🔴 判らないときは何も言わない（開発サーバ・取得失敗）', () => {
    // ここで true を返すと、開発中ずっと横幅が出続ける
    expect(newerBuildAvailable(null, 'index-BBB.js')).toBe(false);
    expect(newerBuildAvailable('index-AAA.js', null)).toBe(false);
    expect(newerBuildAvailable(null, null)).toBe(false);
  });

  it('接客中でも<b>在ることは言う</b> —— 入れ替えの可否とは別の問い', () => {
    // shouldSwapCounterBuild は客が居れば false。こちらは「在るか」だけなので true。
    expect(shouldSwapCounterBuild({ running: 'index-AAA.js', latest: 'index-BBB.js', hasSession: true, soundArmed: false, now: NOON }))
      .toBe(false);
    expect(newerBuildAvailable('index-AAA.js', 'index-BBB.js')).toBe(true);
  });
});
