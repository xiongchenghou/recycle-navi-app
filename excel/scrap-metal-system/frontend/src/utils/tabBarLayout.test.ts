import { describe, expect, it } from 'vitest';
import { TAB_MAX_W, centerScrollTarget, offscreenSide, planBlankFold, splitBlankTabs, tabCapacity } from './tabBarLayout';

const tab = (id: string, isBlank: boolean) => ({ id, isBlank });

const all = (ids: string) => new Set(ids.split(''));

describe('planBlankFold（大王 2026-10-24 屏 B: 入るなら空白も普通に並べ、溢れたときだけ最右から畳む）', () => {
  const tabs = [tab('a', false), tab('b', true), tab('c', false), tab('d', true), tab('e', true)];
  it('最小幅で入るなら 1 枚も畳まない', () => {
    expect(planBlankFold(tabs, 'a', new Set(), 5, 4)).toEqual(new Set());
  });
  it('溢れたら最右の空白から、胶囊の分まで入るように畳む', () => {
    expect(planBlankFold(tabs, 'a', new Set(), 4, 3)).toEqual(all('ed'));
    expect(planBlankFold(tabs, 'a', new Set(), 4, 4)).toEqual(all('e'));
  });
  it('選択中・iPad／署名の標籤は畳まない（次の空白へ進む）', () => {
    expect(planBlankFold(tabs, 'e', new Set(['d']), 4, 4)).toEqual(all('b'));
  });
  it('畳める空白が足りなければ、畳めるだけ畳む（内容のある標籤は畳まない）', () => {
    expect(planBlankFold(tabs, 'a', new Set(), 1, 1)).toEqual(all('bde'));
  });
});

describe('tabCapacity（最小幅で一行に何枚）', () => {
  it('「＋」の幅を引き、間隔込みで数える', () => {
    // 190×5 + 5×4 = 970 → 970 + 48 で 5 枚、1 px 足りなければ 4 枚
    expect(tabCapacity(1018, 48, 5)).toBe(5);
    expect(tabCapacity(1017, 48, 5)).toBe(4);
  });
  it('狭くても 1 枚は数える', () => {
    expect(tabCapacity(100, 48, 5)).toBe(1);
  });
});

describe('splitBlankTabs（畳むと決めた空白を「＋N 空白」へ）', () => {
  it('畳むと決めた空白だけが合流し、並び順は変わらない', () => {
    const { shown, merged } = splitBlankTabs(
      [tab('a', false), tab('b', true), tab('c', false), tab('d', true)], 'a', new Set(), all('d'));
    expect(shown.map(x => x.id)).toEqual(['a', 'b', 'c']);
    expect(merged.map(x => x.id)).toEqual(['d']);
  });

  it('決めた後で選択中になった空白は合流しない（押している標籤が消えない）', () => {
    const { shown, merged } = splitBlankTabs([tab('a', true), tab('b', true)], 'a', new Set(), all('ab'));
    expect(shown.map(x => x.id)).toEqual(['a']);
    expect(merged.map(x => x.id)).toEqual(['b']);
  });

  it('iPad を握る／署名が届いた標籤は空白でも残す（印が消えると探せない）', () => {
    const { shown, merged } = splitBlankTabs([tab('a', false), tab('b', true), tab('c', true)], 'a', new Set(['b']), all('bc'));
    expect(shown.map(x => x.id)).toEqual(['a', 'b']);
    expect(merged.map(x => x.id)).toEqual(['c']);
  });

  it('内容のある標籤は何があっても合流しない', () => {
    const { merged } = splitBlankTabs([tab('a', false), tab('b', false)], 'a', new Set(), all('ab'));
    expect(merged).toEqual([]);
  });
});

describe('centerScrollTarget（選択中を中央へ）', () => {
  const track = { clientWidth: 1000, scrollWidth: 3000 };
  it('標籤の中心が見える幅の中心に来る', () => {
    expect(centerScrollTarget(track, 1000, TAB_MAX_W)).toBe(1000 - (1000 - TAB_MAX_W) / 2);
  });
  it('左端・右端では端で止まる（隙間を作らない）', () => {
    expect(centerScrollTarget(track, 0, TAB_MAX_W)).toBe(0);
    expect(centerScrollTarget(track, 2900, TAB_MAX_W)).toBe(2000);
  });
  it('右に貼り付く + の幅を見える幅から引いて中心を取る', () => {
    expect(centerScrollTarget(track, 1000, 340, 100)).toBe(1000 - (900 - 340) / 2);
  });
  it('溢れていなければ 0', () => {
    expect(centerScrollTarget({ clientWidth: 1000, scrollWidth: 800 }, 300, 340)).toBe(0);
  });
});

describe('offscreenSide（標籤が見える範囲の外か）', () => {
  const trackRect = { left: 100, right: 1100 };
  it('左へ隠れた・右へ隠れた・見えている', () => {
    expect(offscreenSide(trackRect, { left: -200, right: 90 })).toBe('left');
    expect(offscreenSide(trackRect, { left: 1200, right: 1390 })).toBe('right');
    expect(offscreenSide(trackRect, { left: 400, right: 590 })).toBeNull();
  });
  it('半分見えていれば外とは言わない', () => {
    expect(offscreenSide(trackRect, { left: 20, right: 210 })).toBeNull();
  });
  it('右の + に覆われた分は外へ数える', () => {
    expect(offscreenSide(trackRect, { left: 1060, right: 1250 }, 54)).toBe('right');
  });
  it('幅 0（未配置・隠れている）は外としない', () => {
    expect(offscreenSide(trackRect, { left: 0, right: 0 })).toBeNull();
  });
});
