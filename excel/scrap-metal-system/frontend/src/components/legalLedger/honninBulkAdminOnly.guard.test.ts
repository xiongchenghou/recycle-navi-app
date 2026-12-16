import { describe, it, expect } from 'vitest';
import { NAV_ENTRIES, canAccess, visibleEntries } from '../../navConfig';
import appSrc from '../../App.tsx?raw';

/**
 * 本人確認書のまとめ落としは管理者だけ（裁定 288〔仮番〕・大王 2026-11-18「只有管理员」）。
 *
 * 三層のうち前端の 2 層（メニュー・ルート）と、「この区画と API がその 1 頁の外へ漏れていない」ことをここで固定する。
 * 後端の層（`HonninKakuninBulkController` クラスレベル `@RequireRole("ADMIN")`・メソッドで緩めない）は
 * 後端の `HonninKakuninBulkControllerTest.adminOnly` が見る。
 *
 * 区画そのものは役割を見ていない（置かれた頁の門に頼る）ので、
 * 別の頁へ置かれた瞬間に操作員の画面へ出る —— だから「置き場は 1 か所」を機械で数える。
 */
const sources = import.meta.glob(['../../**/*.{ts,tsx}', '!../../**/*.test.{ts,tsx}'], {
  query: '?raw', import: 'default', eager: true,
}) as Record<string, string>;

/** その文字列を含む（テスト以外の）源の一覧。src/ からの相対で返す */
function filesContaining(needle: string): string[] {
  return Object.entries(sources)
    .filter(([, src]) => src.includes(needle))
    // glob の鍵はこの文件からの相対（'./X'・'../X'・'../../pages/X'）→ src/ からの道へ直す
    .map(([path]) => new URL(path, 'file:///components/legalLedger/').pathname.slice(1))
    .sort();
}

describe('本人確認書まとめ落とし: 管理者だけ（裁定 288〔仮番〕）', () => {
  it('走査が効いている（母数）: 源を数百本読めていて、区画の文件が在る', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(300);
    expect(filesContaining('export default function HonninBulkSection')).toEqual([
      'components/legalLedger/HonninBulkSection.tsx',
    ]);
  });

  it('🔴 メニュー: 入口の頁 /legal-ledger は ADMIN だけ・操作員と未ログインには出ない', () => {
    const e = NAV_ENTRIES.find(x => x.to === '/legal-ledger');
    expect(e?.roles).toEqual(['ADMIN']);
    expect(canAccess('/legal-ledger', 'ADMIN')).toBe(true);
    expect(canAccess('/legal-ledger', 'OPERATOR')).toBe(false);
    expect(canAccess('/legal-ledger', null)).toBe(false);
    expect(visibleEntries('OPERATOR', { field: true }).map(x => x.to)).not.toContain('/legal-ledger');
  });

  it('🔴 ルート: App.tsx の門も ADMIN だけ（メニューと食い違うと URL 直打ちで操作員が入れる）・頁の置き場は 1 か所', () => {
    const route = appSrc.split('\n').filter(l => l.includes('path="legal-ledger"'));
    expect(route, 'App.tsx にこのルートが 1 行だけある').toHaveLength(1);
    expect(route[0]).toContain("<RequireRole roles={['ADMIN']}><LegalLedgerPage /></RequireRole>");
    expect(appSrc.match(/<LegalLedgerPage\b/g), '頁を門の外へもう 1 つ置いていない').toHaveLength(1);
    expect(filesContaining('<LegalLedgerPage')).toEqual(['App.tsx']);
  });

  it('🔴 区画は法定台帳の頁にだけ置く（区画自身は役割を見ない＝他の頁へ置くと操作員に出る）', () => {
    // 2026-11-21 から 2 つの出し方を札で切り替える HonninSection が間に入る。置き場はどれも 1 か所
    expect(filesContaining('<HonninSection')).toEqual(['pages/LegalLedgerPage.tsx']);
    expect(filesContaining('<HonninBulkSection')).toEqual(['components/legalLedger/HonninSection.tsx']);
    expect(filesContaining('<HonninSearchSection')).toEqual(['components/legalLedger/HonninSection.tsx']);
  });

  it('🔴 探して選ぶの API を呼ぶのは区画だけ・端点の文字列は api の 1 文件だけ（大王 2026-11-21）', () => {
    // 合計（2026-12-17）の弾窗と hook も呼ぶ。どちらもこの区画からしか使わない
    expect(filesContaining('honninSearchApi.')).toEqual([
      'components/legalLedger/HonninSearchSection.tsx', 'components/legalLedger/HonninTotalsDialog.tsx', 'hooks/useHonninTotals.ts',
    ]);
    expect(filesContaining('<HonninTotalsDialog')).toEqual(['components/legalLedger/HonninSearchSection.tsx']);
    expect(filesContaining("hooks/useHonninTotals'")).toEqual(['components/legalLedger/HonninSearchSection.tsx']);
    expect(filesContaining('/legal-ledger/honnin-search')).toEqual(['api/honninSearch.ts']);
  });

  it('🔴 まとめ落としの API を呼ぶのは区画だけ・端点の文字列は api の 1 文件だけ', () => {
    expect(filesContaining('honninBulkApi.')).toEqual(['components/legalLedger/HonninBulkSection.tsx']);
    expect(filesContaining('/legal-ledger/honnin-bulk')).toEqual(['api/honninBulk.ts']);
  });
});
