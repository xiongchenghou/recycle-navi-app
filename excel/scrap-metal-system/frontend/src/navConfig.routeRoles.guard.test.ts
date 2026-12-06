import { describe, it, expect } from 'vitest';
import { ROUTE_ENTRIES } from './navConfig';
import appSrc from './App.tsx?raw';

/**
 * 三層一致（F6）のうち「メニュー ↔ ルート」を全項目で突き合わせる（変異検証 2026-11-18）。
 *
 * これまでルート側（App.tsx の RequireRole）を見ていたのは 2 項目だけで、法定台帳・税理士・操作員管理・
 * 会社設定・売鉄記録のルートを ['ADMIN','OPERATOR'] へ広げても全部緑のままだった＝URL 直打ちで操作員が入れる。
 * ここでは roles 付きの全項目について、ルートの門がメニューと同じ役割の組か確かめる。
 */

/** メニューとルートの役割をわざと変えてある項目（理由はコメントの所に在る）。足すときは理由も navConfig.ts に書く */
const ROUTE_ROLE_EXCEPTIONS: Record<string, string[]> = {
  // メニューは ADMIN だけ・ルートと後端は ADMIN/OPERATOR（受付 PC の「画面を見る」から操作員も開く）
  '/counter-screen': ['ADMIN', 'OPERATOR'],
};

/** path="x" の Route 1 つ分の文字列（次の <Route まで）。複数行の element にも届く */
function routeBlocks(to: string): string[] {
  const rel = to.replace(/^\//, '');
  const starts = [`path="${rel}"`, `path="/${rel}"`];
  const blocks: string[] = [];
  for (const s of starts) {
    let i = appSrc.indexOf(s);
    while (i >= 0) {
      const next = appSrc.indexOf('<Route ', i + s.length);
      blocks.push(appSrc.slice(i, next < 0 ? undefined : next));
      i = appSrc.indexOf(s, i + s.length);
    }
  }
  return blocks;
}

function routeRoles(block: string): string[] | null {
  const m = block.match(/<RequireRole roles=\{\[([^\]]*)\]\}>/);
  if (!m) return null;
  return m[1].split(',').map(x => x.trim().replace(/^'|'$/g, '')).filter(Boolean).sort();
}

describe('navConfig ↔ App.tsx — ルートの門はメニューと同じ役割の組', () => {
  const roled = ROUTE_ENTRIES.filter(e => e.roles && e.roles.length > 0);

  it('母数: roles 付きの項目が十分あり、App.tsx も読めている（空振りで全部緑にならない）', () => {
    expect(roled.length).toBeGreaterThanOrEqual(20);
    expect(appSrc.length).toBeGreaterThan(5000);
    expect(routeBlocks('/legal-ledger')).toHaveLength(1);
  });

  it.each(roled.map(e => [e.to, e.roles!] as const))('%s', (to, roles) => {
    const blocks = routeBlocks(to);
    expect(blocks, `App.tsx に ${to} のルートが 1 つだけある`).toHaveLength(1);
    const expected = [...(ROUTE_ROLE_EXCEPTIONS[to] ?? roles)].sort();
    expect(routeRoles(blocks[0]), `${to} のルートの RequireRole`).toEqual(expected);
  });

  it('例外の表に書いた項目は実在し、本当にメニューと違う（直したら表から消す）', () => {
    for (const [to, routeRolesWanted] of Object.entries(ROUTE_ROLE_EXCEPTIONS)) {
      const e = ROUTE_ENTRIES.find(x => x.to === to);
      expect(e, to).toBeDefined();
      expect([...(e!.roles ?? [])].sort()).not.toEqual([...routeRolesWanted].sort());
    }
  });
});
