import { describe, expect, it } from 'vitest';

/**
 * 底の導線（Layout.tsx の TOUCH_NAV_ONLY・fixed bottom-0 z-50・高さ 64px）が操作の釦を覆わないこと。
 *
 * 導線が消える条件は「幅≥768px かつ pointer:fine」で、幅だけではない（触屏の iPad には出る）。
 * だから `md:bottom-*` は誤りで、`[@media(min-width:768px)_and_(pointer:fine)]:bottom-*` と書く。
 * main の pb は流れの中の物にしか効かない。fixed と sticky bottom-0（main の底へ貼り付く）には効かない。
 *
 * 2026-11-06 に商品管理の保存釦（738〜786・導線は 747 から）で見つかり、全画面を調べた。
 */

const sources = import.meta.glob(['../pages/**/*.tsx', '../components/**/*.tsx'], {
  eager: true, query: '?raw', import: 'default',
}) as Record<string, string>;

const entryShell = import.meta.glob('../styles/entry-shell.css', {
  eager: true, query: '?raw', import: 'default',
}) as Record<string, string>;

/** 導線の 64px より上で止める値か（calc の最初の px で見る） */
function clearsNav(token: string): boolean {
  const m = /^bottom-\[calc\((\d+)px\+env\(safe-area-inset-bottom/.exec(token);
  return m !== null && Number(m[1]) >= 64;
}

/** 1 行の問題の字句を返す。空なら問題なし */
function coveredTokens(line: string): string[] {
  const tokens = line.split(/[\s"'`{}]+/);
  if (!tokens.some((t) => t === 'fixed' || t === 'sticky')) return [];
  return tokens.filter((t) => (
    /^(sm|md|lg):bottom-/.test(t) || (t.startsWith('bottom-') && !clearsNav(t))
  ));
}

const INLINE_PINNED = /position:\s*'(?:fixed|sticky)'[^}\n]*\bbottom:\s*\d|\bbottom:\s*\d[^}\n]*position:\s*'(?:fixed|sticky)'/;

function stripComments(body: string): string {
  return body.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

/** 覆われない理由があるもの。増やすときは理由を書く（件数は行数ではなく該当の数） */
const EXEMPT: Record<string, { count: number; why: string }> = {
  'components/Layout.tsx': { count: 1, why: '導線そのもの' },
  'components/PurchaseMatrixViews.tsx': { count: 1, why: '表の合計行。表自身の滾動枠の底に貼り付く' },
  'components/legalLedger/HonninTotalsDialog.tsx': { count: 1, why: '表の合計行。Modal の中の表自身の滾動枠の底に貼り付く（釦ではない）' },
  'components/counter/CorporateQuickDialog.tsx': { count: 1, why: 'Modal の中（aria-modal で導線は隠れる）' },
  'components/counter/CounterFaces.tsx': { count: 2, why: '/counter は Layout の外で導線が無い' },
  'components/counter/CounterReviewAsk.tsx': { count: 1, why: '/counter は Layout の外で導線が無い（完了画面の角の QR）' },
  'components/OperatorDetailPanel.tsx': { count: 1, why: '操作員の抽屉（OperatorDrawer）の中。抽屉は data-owns-touch-screen で開いている間は導線を下げる' },
};

function scan(): { hits: Record<string, string[]>; pinnedFiles: number } {
  const hits: Record<string, string[]> = {};
  let pinnedFiles = 0;
  for (const [path, raw] of Object.entries(sources)) {
    if (path.includes('.test.')) continue;
    const file = path.replace('../', '');
    const found: string[] = [];
    let pinned = false;
    stripComments(raw).split('\n').forEach((line) => {
      const bad = coveredTokens(line);
      if (bad.length) found.push(...bad);
      if (INLINE_PINNED.test(line)) found.push('inline bottom');
      if (/(?:^|[\s"'`])(?:fixed|sticky)(?:[\s"'`]).*bottom-/.test(line)) pinned = true;
    });
    if (pinned) pinnedFiles += 1;
    if (found.length) hits[file] = found;
  }
  return { hits, pinnedFiles };
}

describe('底の導線が操作の釦を覆わない', () => {
  it('走査が効いている（母数と陽性対照）', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(300);
    const { pinnedFiles } = scan();
    expect(pinnedFiles).toBeGreaterThanOrEqual(8);
    // 必ず拾えるはずの導線そのものが拾えていること
    expect(scan().hits['components/Layout.tsx']).toEqual(['bottom-0']);
  });

  it('判定そのもの: 覆われる書き方は赤・避けた書き方は緑', () => {
    expect(coveredTokens('className="sticky bottom-0 z-10"')).toEqual(['bottom-0']);
    expect(coveredTokens('className="fixed bottom-4 z-30"')).toEqual(['bottom-4']);
    expect(coveredTokens('className="fixed bottom-[calc(57px+env(safe-area-inset-bottom,0px))]"')).toHaveLength(1);
    expect(coveredTokens('className="fixed bottom-[calc(64px+env(safe-area-inset-bottom,0px))] md:bottom-0"')).toEqual(['md:bottom-0']);
    expect(coveredTokens('className="fixed bottom-[calc(64px+env(safe-area-inset-bottom,0px))] [@media(min-width:768px)_and_(pointer:fine)]:bottom-0"')).toEqual([]);
    expect(coveredTokens('className="fixed inset-0"')).toEqual([]);
    expect(coveredTokens('className="absolute bottom-0"')).toEqual([]);
    expect(INLINE_PINNED.test("style={{ position: 'fixed', right: 8, bottom: 8 }}")).toBe(true);
    expect(INLINE_PINNED.test("style={{ position: 'fixed', right: 8, width: 140 }}")).toBe(false);
  });

  it('全画面に覆われる書き方が無い（除外は理由つきの表だけ）', () => {
    const { hits } = scan();
    const unexpected = Object.entries(hits)
      .filter(([file, found]) => EXEMPT[file]?.count !== found.length)
      .map(([file, found]) => `${file}: ${found.join(' ')}`);
    expect(unexpected, '導線の上で止めるか、EXEMPT へ理由を書く').toEqual([]);
  });

  it('除外の表に死に札が無い', () => {
    const { hits } = scan();
    for (const file of Object.keys(EXEMPT)) expect(hits[file], file).toBeDefined();
  });

  it('編集欄の保存帯: 分類盤面は導線の上・価格表の浮き層は自分の枠の底', () => {
    const body = sources['../components/product/ProductBoardPanel.tsx'];
    expect(body).toContain('bottom-[calc(64px+env(safe-area-inset-bottom,0px))]');
    expect(body).toContain('[[data-grid-overlay]_&]:bottom-0');
    expect(sources['../components/product/ProductPriceGrid.tsx']).toContain('data-grid-overlay=""');
  });

  it('価格表の高さ: 触屏は導線 64px を引き、PC は 100dvh-210px のまま', () => {
    const body = sources['../components/product/ProductPriceGrid.tsx'];
    expect(body).toContain('h-[calc(100dvh-274px-env(safe-area-inset-bottom,0px))]');
    expect(body).toContain('[@media(min-width:768px)_and_(pointer:fine)]:h-[calc(100dvh-210px)]');
  });

  it('全画面を取る層は data-owns-touch-screen で導線を隠す', () => {
    const css = Object.values(entryShell)[0];
    expect(css).toContain('[data-owns-touch-screen]');
    for (const file of [
      '../components/ProductSelector.tsx',
      '../components/cash/LedgerBook.tsx',
      '../components/PurchaseMatrixViews.tsx',
      '../pages/CashManagementPage.tsx',
    ]) expect(sources[file], file).toContain('data-owns-touch-screen');
  });
});
