import { describe, expect, it } from 'vitest';
import { noticePageOf } from './newBuildNotice';
import layoutSrc from '../components/Layout.tsx?raw';
import newSlipSrc from '../pages/NewSlip.tsx?raw';
import sideMenuSrc from '../components/nav/SideMenu.tsx?raw';

const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1').replace(/\{\s*\}/g, '');

describe('noticePageOf（記録に載せる頁）', () => {
  it.each([
    ['/dashboard', 'dashboard'], ['/cash', 'cash'], ['/history?plate=1234', 'history'],
    ['/new-slip#x', 'new-slip'], ['/cash/old', 'cash'], ['/', 'root'], ['', 'root'],
  ])('%s → %s', (path, page) => expect(noticePageOf(path)).toBe(page));
});

describe('🔴 知らせは画面に 1 つ（開単頁で二重に出さない）', () => {
  it('母数', () => {
    expect(layoutSrc.length).toBeGreaterThan(10_000);
    expect(newSlipSrc.length).toBeGreaterThan(20_000);
  });
  it('Layout が 1 回だけ置く（触る端末の札）・見張りは縦横どちらの殻でも 1 つ', () => {
    expect(code(layoutSrc).split('<AppNewBuildNotice />').length - 1).toBe(1);
    expect(code(layoutSrc).split('<NewBuildNoticeProvider>').length - 1).toBe(2);
    expect(code(layoutSrc)).not.toMatch(/useNewerBuild/);
  });
  it('🔴 触る端末の余白は Outlet の後ろ（前に置くと頁を押し下げる・111）', () => {
    const c = code(layoutSrc);
    expect(c.split('<AppNewBuildNoticeSpacer />').length - 1).toBe(1);
    expect(c.indexOf('<AppNewBuildNoticeSpacer />')).toBeGreaterThan(c.indexOf('<Outlet />'));
    expect(c.indexOf('<AppNewBuildNoticeSpacer />')).toBeLessThan(c.indexOf('</main>'));
  });
  it('🔴 PC は菜单栏の会社ロゴの席に出す（大王 11-13「放进左侧菜单栏」・横バー畳む/開く・縦の細い列/開いた板の 4 つ）', () => {
    expect(code(layoutSrc).match(/<NavNewBuildSlot variant="(icon|row)"/g)).toEqual(['<NavNewBuildSlot variant="icon"', '<NavNewBuildSlot variant="row"']);
    expect(code(sideMenuSrc).match(/<NavNewBuildSlot variant="(rail|row)"/g)).toEqual(['<NavNewBuildSlot variant="rail"', '<NavNewBuildSlot variant="row"']);
  });
  it('開単頁は自分では見張らない・出さない', () => {
    expect(code(newSlipSrc)).not.toMatch(/NewBuildBanner|useNewerBuild/);
  });
});
