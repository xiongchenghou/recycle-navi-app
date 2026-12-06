import { describe, expect, it } from 'vitest';
import { PAGE_BOTTOM_NAV_SPACE } from '../components/PageTransition';
import layoutSource from '../components/Layout.tsx?raw';
import transitionSource from '../components/PageTransition.tsx?raw';

/**
 * 触る端末の底の導線（64px）が、長い頁の最後の行を隠さないこと（2026-11-25・375×812 で 27 画面が隠れていた）。
 *
 * main の pb は、h-full の入れ物からはみ出す頁には効かない。頁の流れの末尾（入れ物の ::after）で空ける。
 * 頁ごとに 64px を足して逃げると二重になる。
 */
const PC = '[@media(min-width:768px)_and_(pointer:fine)]:';
const pages = import.meta.glob(['../pages/**/*.tsx', '!../pages/**/*.test.tsx'], { eager: true, query: '?raw', import: 'default' }) as Record<string, string>;
const styles = import.meta.glob(['../styles/**/*.css'], { eager: true, query: '?raw', import: 'default' }) as Record<string, string>;

const stripComments = (body: string) => body.replace(/\/\*[\s\S]*?\*\//g, '');
const NAV_PX = 64;

/**
 * 手機に効く下の余白のうち、導線の高さ（64px）以上の字句。`pb-16` 以上・`pb-[…px…]`・`pb-[calc(…)]`。
 * `md:` などの PC 側だけの指定と、`fixed bottom-*`（余白ではない）は数えない。
 */
const ownSpace = (body: string) => [...stripComments(body).matchAll(/(?<![\w:-])((?:[\w-]+:)*)pb-(?:(\d+(?:\.5)?)|\[([^\]]+)\])(?![\w.-])/g)]
  .filter(([, variants, step, value]) => {
    if (/(?:^|:)(?:sm|md|lg|xl|2xl):/.test(variants)) return false;
    const px = step ? Number(step) * 4 : Math.max(0, ...[...value.matchAll(/(\d+(?:\.\d+)?)(px|rem)/g)].map(m => Number(m[1]) * (m[2] === 'rem' ? 16 : 1)));
    return px >= NAV_PX;
  })
  .map(m => m[0]);

/** 残してよい物。導線ではなく、その上に固定される帯の分 */
const EXEMPT: Record<string, string> = {
  '../pages/CompanySettingsPage.tsx': '画面の下に固定される保存帯の分',
  '../pages/DailyCashSettlementPage.tsx': '導線の上に固定される締めの帯（約 65px）の分',
  '../pages/ProductPriceCenterPage.tsx': '導線の上に固定される保存帯の分（PC でも下に固定される）',
};

/** 頁の根の余白を持つ CSS。ここへ安全域つきの下の余白を書き戻すと二重になる */
const PAGE_ROOT_CSS = ['../styles/purchase-matrix.css'];
const cssOwnSpace = (css: string) => stripComments(css).match(/(?<![\w-])padding(?:-bottom)?:[^;}]*safe-area-inset-bottom[^;}]*/g) ?? [];

describe('頁の末尾に底の導線の分が空いている', () => {
  it('入れ物が末尾の余白を持ち、頁遷移の有無で落ちない', () => {
    expect(transitionSource).toContain('`h-full ${PAGE_BOTTOM_NAV_SPACE}${cls ? ` ${cls}` : \'\'}`');
    for (const token of ['after:block', "after:content-['']", `${PC}after:hidden`]) {
      expect(PAGE_BOTTOM_NAV_SPACE.split(' ')).toContain(token);
    }
  });

  it('高さは main の pb と同じ・消える条件は導線が消える条件と同じ', () => {
    const main = /<main[^>]*className="([^"]+)"/.exec(layoutSource)?.[1] ?? '';
    const mainHeight = /(?:^| )pb-\[(calc\([^\]]+\))\]/.exec(main)?.[1];
    expect(mainHeight, 'main の pb を読み取れない').toBeTruthy();
    expect(PAGE_BOTTOM_NAV_SPACE).toContain(`after:h-[${mainHeight}]`);
    expect(/TOUCH_NAV_ONLY = '([^']+)'/.exec(layoutSource)?.[1]).toContain(`${PC}hidden`);
    expect(main).toContain(`${PC}pb-0`);
  });

  it('新しい版の札の余白も頁の流れの中に在る', () => {
    expect(layoutSource).toContain('<PageTransition><Outlet /><AppNewBuildNoticeSpacer /></PageTransition>');
    expect(layoutSource.match(/<AppNewBuildNoticeSpacer/g)).toHaveLength(1);
  });

  it('頁が自前で導線の分を二重に足していない', () => {
    expect(Object.keys(pages).length).toBeGreaterThan(40);
    const own = Object.entries(pages).filter(([, body]) => ownSpace(body).length).map(([path]) => path);
    expect(own.sort()).toEqual(Object.keys(EXEMPT).sort());
  });

  it.each([
    ['className="px-4 pb-24 md:px-6 md:pb-8"', 1],
    ['className="px-4 pb-4 max-md:pb-24 md:px-6 md:pb-6"', 1],
    ['className="pb-16"', 1],
    ['className="pb-[80px]"', 1],
    ['className="pb-[5rem]"', 1],
    ['className="px-4 pb-[calc(96px+env(safe-area-inset-bottom,0px))] md:px-6"', 1],
    ['className="px-4 pb-8 md:pb-24 lg:pb-32"', 0],
    ['className="pb-[env(safe-area-inset-bottom)]"', 0],
    ['className="fixed bottom-[calc(64px+env(safe-area-inset-bottom,0px))]"', 0],
    ['/* 以前は max-md:pb-24 で逃げていた */', 0],
  ])('数え方: %s → %i', (body, count) => {
    expect(ownSpace(body)).toHaveLength(count);
  });

  it('頁の根の CSS も自前で足していない', () => {
    for (const path of PAGE_ROOT_CSS) {
      expect(styles[path]?.length ?? 0, `${path} を読めていない`).toBeGreaterThan(200);
      expect(cssOwnSpace(styles[path]), path).toEqual([]);
    }
    expect(cssOwnSpace('.x { padding: 12px 14px calc(96px + env(safe-area-inset-bottom, 0px)); }')).toHaveLength(1);
    expect(cssOwnSpace('.x { bottom: calc(64px + env(safe-area-inset-bottom, 0px)); }')).toHaveLength(0);
  });
});
