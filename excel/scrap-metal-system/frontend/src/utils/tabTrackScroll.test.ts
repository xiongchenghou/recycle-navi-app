import { describe, it, expect } from 'vitest';
import { wheelToHorizontalScroll, hasMoreTabsToTheRight, hasMoreTabsToTheLeft, pageScrollTarget, tabScrollbarGeometry, thumbDragToScrollLeft } from './tabTrackScroll';

const track = (scrollLeft: number, scrollWidth = 2000, clientWidth = 1000) => ({ scrollLeft, scrollWidth, clientWidth });
const wheel = (deltaY: number, extra: Partial<{ deltaX: number; ctrlKey: boolean; deltaMode: number }> = {}) =>
  ({ deltaX: 0, ctrlKey: false, deltaY, ...extra });

describe('縦ホイールを横送りに読み替える', () => {
  it('下へ回すと右へ、上へ回すと左へ送る', () => {
    expect(wheelToHorizontalScroll(wheel(120), track(0))).toBe(120);
    expect(wheelToHorizontalScroll(wheel(-120), track(300))).toBe(180);
  });

  it('端を越えない', () => {
    expect(wheelToHorizontalScroll(wheel(9999), track(0))).toBe(1000);
    expect(wheelToHorizontalScroll(wheel(-9999), track(1000))).toBe(0);
  });

  it('端に着いたあとは手を出さない（その上でページを送れなくしない）', () => {
    expect(wheelToHorizontalScroll(wheel(120), track(1000))).toBeNull();
    expect(wheelToHorizontalScroll(wheel(-120), track(0))).toBeNull();
  });

  it('端の判定に 1px の遊びを持つ — 小数の scrollLeft で永久に握り続けない', () => {
    // 拡大表示だと scrollWidth/clientWidth は整数、scrollLeft は小数になる。
    // 厳密比較だと「あと 0.5px」が毎回残り、preventDefault だけが効き続ける。
    expect(wheelToHorizontalScroll(wheel(120), track(999.5))).toBeNull();
    expect(wheelToHorizontalScroll(wheel(-120), track(0.5))).toBeNull();
    // 遊びを超えて動けるならちゃんと送る
    expect(wheelToHorizontalScroll(wheel(120), track(998))).toBe(1000);
  });

  it('deltaMode=1（行）は画素へ直す — Firefox の 1 ノッチ 3 行が 3px にならない', () => {
    expect(wheelToHorizontalScroll(wheel(3, { deltaMode: 1 }), track(0))).toBe(48);
    expect(wheelToHorizontalScroll(wheel(-3, { deltaMode: 1 }), track(100))).toBe(52);
  });

  it('deltaMode=2（頁）は一画面ぶん送る', () => {
    expect(wheelToHorizontalScroll(wheel(1, { deltaMode: 2 }), track(0))).toBe(1000);
    expect(wheelToHorizontalScroll(wheel(1, { deltaMode: 2 }), track(0, 3000, 500))).toBe(500);
  });

  it('deltaMode を省略したら画素扱い（既定の Chromium）', () => {
    expect(wheelToHorizontalScroll(wheel(40), track(0))).toBe(40);
    expect(wheelToHorizontalScroll(wheel(40, { deltaMode: 0 }), track(0))).toBe(40);
  });

  it('溢れていなければ触らない', () => {
    expect(wheelToHorizontalScroll(wheel(120), track(0, 800, 1000))).toBeNull();
    expect(wheelToHorizontalScroll(wheel(120), track(0, 1000, 1000))).toBeNull();
  });

  it('拡大縮小（Ctrl+ホイール）は奪わない', () => {
    expect(wheelToHorizontalScroll(wheel(120, { ctrlKey: true }), track(0))).toBeNull();
  });

  it('横 delta はブラウザに任せる（トラックパッドの横スワイプ）', () => {
    expect(wheelToHorizontalScroll(wheel(10, { deltaX: 120 }), track(0))).toBeNull();
    expect(wheelToHorizontalScroll(wheel(0), track(0))).toBeNull();
  });

  it('壊れた値では何もしない', () => {
    expect(wheelToHorizontalScroll(wheel(NaN), track(0))).toBeNull();
    expect(wheelToHorizontalScroll(wheel(Infinity), track(0))).toBeNull();
  });
});

describe('右にまだタブが残っているか', () => {
  it('右端に着いていなければ true', () => {
    expect(hasMoreTabsToTheRight(track(0))).toBe(true);
    expect(hasMoreTabsToTheRight(track(500))).toBe(true);
  });

  it('右端に着いたら false（小数の残りは端とみなす）', () => {
    expect(hasMoreTabsToTheRight(track(1000))).toBe(false);
    expect(hasMoreTabsToTheRight(track(999.5))).toBe(false);
  });

  it('溢れていなければ false', () => {
    expect(hasMoreTabsToTheRight(track(0, 800, 1000))).toBe(false);
  });
});

describe('浮かせたスクロールバーの寸法', () => {
  const track = (scrollLeft: number, scrollWidth = 2000, clientWidth = 1000) => ({ scrollLeft, scrollWidth, clientWidth });

  it('溢れていなければ出さない', () => {
    expect(tabScrollbarGeometry(track(0, 800, 1000), 500).visible).toBe(false);
    expect(tabScrollbarGeometry(track(0, 1000, 1000), 500).visible).toBe(false);
  });

  it('つまみの幅は「見える幅 / 中身の幅」の比', () => {
    // 1000/2000 = 半分
    expect(tabScrollbarGeometry(track(0), 400).thumbWidth).toBe(200);
  });

  it('短くなりすぎたら掴める下限で止める', () => {
    // 1000/20000 = 5% → 400*0.05 = 20px しかないので下限 32 へ
    expect(tabScrollbarGeometry(track(0, 20000, 1000), 400).thumbWidth).toBe(32);
  });

  it('左端で 0、右端で目一杯まで行く（下限で切ったときも端に着く）', () => {
    const rail = 400;
    expect(tabScrollbarGeometry(track(0), rail).thumbLeft).toBe(0);
    expect(tabScrollbarGeometry(track(1000), rail).thumbLeft).toBe(rail - 200);
    // 下限で切られた場合も右端に着く — ここを scrollWidth 基準で書くと着かない
    const narrow = tabScrollbarGeometry(track(19000, 20000, 1000), rail);
    expect(narrow.thumbLeft).toBe(rail - narrow.thumbWidth);
  });

  it('端を越えた scrollLeft でもつまみは軌道から出ない', () => {
    const g = tabScrollbarGeometry(track(99999), 400);
    expect(g.thumbLeft).toBe(400 - g.thumbWidth);
    expect(tabScrollbarGeometry(track(-50), 400).thumbLeft).toBe(0);
  });
});

describe('つまみを掴んで送る', () => {
  const track = (scrollLeft: number, scrollWidth = 2000, clientWidth = 1000) => ({ scrollLeft, scrollWidth, clientWidth });

  it('つまみの移動量を中身の送り量へ比で換算する', () => {
    // rail 400 / thumb 200 → travel 200、maxScroll 1000 なので 1px = 5px
    expect(thumbDragToScrollLeft(0, 100, track(0), 400)).toBe(500);
    expect(thumbDragToScrollLeft(500, -100, track(500), 400)).toBe(0);
  });

  it('端で止まる', () => {
    expect(thumbDragToScrollLeft(0, 99999, track(0), 400)).toBe(1000);
    expect(thumbDragToScrollLeft(1000, -99999, track(1000), 400)).toBe(0);
  });

  it('送れないときは動かさない（0 除算を作らない）', () => {
    expect(thumbDragToScrollLeft(0, 100, track(0, 800, 1000), 400)).toBe(0);
    // rail がつまみ下限と同じ＝travel 0
    expect(thumbDragToScrollLeft(0, 100, track(0, 20000, 1000), 32)).toBe(0);
  });
});

describe('一頁ぶん送る', () => {
  const track = (scrollLeft: number, scrollWidth = 2000, clientWidth = 1000) => ({ scrollLeft, scrollWidth, clientWidth });
  it('見えている幅から + の占有を引いた分だけ動く', () => {
    expect(pageScrollTarget(track(0), 1, 54)).toBe(946);
    expect(pageScrollTarget(track(946), -1, 54)).toBe(0);
  });
  it('端で止まる', () => {
    expect(pageScrollTarget(track(500), 1, 54)).toBe(1000);
    expect(pageScrollTarget(track(100), -1, 54)).toBe(0);
    expect(pageScrollTarget(track(0, 800, 1000), 1, 54)).toBe(0);
  });
  it('左にまだあるか', () => {
    expect(hasMoreTabsToTheLeft({ scrollLeft: 0 })).toBe(false);
    expect(hasMoreTabsToTheLeft({ scrollLeft: 0.5 })).toBe(false);
    expect(hasMoreTabsToTheLeft({ scrollLeft: 2 })).toBe(true);
  });
});
