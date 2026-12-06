import { describe, it, expect } from 'vitest';
import appSrc from '../App.tsx?raw';
import { codeOnly } from './testing/sourceGuards';

/**
 * 「見出しを持つ画面は必ず共通の `PageHeader` を使う」ことを機械で数える守衛。
 *
 * ## なぜ要るのか — 規則を書き足しても効かなかったから
 *
 * 2026-08-17、5 画面に「‹ 戻る」を入れて commit の標題に「全系統」と書いた。
 * 実際は **25 ルート中 5 つ**だけだった。大王が全画面を触って気づいた:
 *
 * > 買掛金管理，ダッシュボード，統計レポート，还有好多好多页面都没有返回按钮，
 * > **这是为什么呢？理由是什么，你漏掉了，还有什么原因呢？**
 *
 * 漏れだった。しかも `BackButton.tsx` の注釈に**自分で「片方だけ付く食い違いが
 * 起き得る」と予告しておきながら**踏んだ。**注意書きは効かない。**
 * 効くのは「機械で数えて 0 になるまで落とす」ことだけ
 *（同じ結論に `utils/touchTarget.ts` でも到達している）。
 *
 * ## 数え方
 *
 * `App.tsx` のルート表を正本にする。ページ側の import を数えるのではなく
 * **ルートに載っている画面**を数えるので、「新しい画面を足したが守衛に登録し忘れた」
 * という抜け道が無い。
 */

/**
 * `App.tsx` がルートに載せている画面の一覧。
 *
 * ⚠️ **遅延読込と直輸入の両方を拾う。** 最初は `lazy(() => import('./pages/Xxx'))` だけを
 * 見ていたが、`LoginPage` は素の `import LoginPage from './pages/LoginPage'` で、
 * 数えられていなかった（許可リストの整合性チェックが赤くなって気づいた）。
 * 片方だけ見る走査は「在るのに見えない」を作る。
 */
function routedPages(src: string): string[] {
  const code = codeOnly(src);
  const lazyOnes = Array.from(code.matchAll(/import\(['"]\.\/pages\/([A-Za-z0-9_]+)['"]\)/g)).map((m) => m[1]);
  const direct = Array.from(code.matchAll(/^import\s+\w+\s+from\s+['"]\.\/pages\/([A-Za-z0-9_]+)['"]/gm)).map(
    (m) => m[1],
  );
  return Array.from(new Set([...lazyOnes, ...direct]));
}

/**
 * `PageHeader` を使わなくてよい画面。**名指しで、理由つきで**許可する。
 *
 * ⚠️ ここに足すのは「本当に見出しが要らない画面」だけ。
 * 面倒だからという理由で足すと、この守衛は守衛でなくなる。
 */
const ALLOWED_WITHOUT_HEADER: ReadonlyArray<{ page: string; why: string }> = [
  { page: 'LoginPage', why: '認証画面。Layout の外側（AuthShell）で導航が無く、戻る先も無い' },
  { page: 'ChangePasswordPage', why: '同上。強制変更中なので他画面へ移動させない' },
  { page: 'SetPinPage', why: '同上。初回PIN強制設定中。ChangePasswordPage と同型で Layout の外側（AuthShell）に居る' },
  { page: 'EmergencyRecoverPage', why: '認証画面（特別アカウントのパスワード再設定・ログイン不要）。LoginPage と同じ AuthShell の中で導航が無い' },
  { page: 'EmergencyLockPage', why: '特別アカウント専用の 1 画面（緊急ロック・裁定 300）。Layout と PinGate の外で導航が無く、ほかの画面へ行かせない' },
  {
    page: 'ScaleHistoryPage',
    why: '大秤履歴（裁定 229）。同じ ScaleHistoryView を開単頁の上にも開くので、題と戻るは View が持つ。'
      + '上端は題・検索・状態が一体の 1 行で、一屏の行数を最優先する',
  },
  { page: 'NewSlip', why: '見出しを持たない。上部は高さ可変のタブ帯で、いちばん空間が惜しい画面' },
  {
    page: 'CounterTabletPage',
    why: 'お客様が直接触る受付端末（V93）。Layout の外側に居て導航が無く、'
      + '見るのは操作員ではなく客。PageHeader は操作員向けの部品（戻る・画面名）なので、'
      + '置くと客に「戻れる場所がある」と誤解させる。代わりに端末名と言語切替を自前で持つ',
  },
  {
    page: 'CounterScreenPage',
    why: 'OCR 端末の画面を観る別窓（window.open の小窓・2026-10-16）。Layout の外側で導航が無く、'
      + '戻る先も無い。画面の大半を再生領域に使うので、上端は端末選択と状態だけの細い帯にする',
  },
  {
    page: 'MetalTrendPage',
    why: 'お客様に見せる相場の頁（/trend・ログインなし・2026-11-19）。Layout の外側に居て導航が無く、'
      + '見るのは操作員ではなく客。PageHeader の「戻る」は系統の中へ戻る釦なので、客の手機では行き先が無い。'
      + '代わりに店名・題・言語切替を自前で持つ（CounterTabletPage と同じ理由）',
  },
];

const ALLOWED = new Set(ALLOWED_WITHOUT_HEADER.map((a) => a.page));

/**
 * URL だけを判定し、実際の画面へそのまま委譲する透過アダプタ。
 *
 * これは `ALLOWED_WITHOUT_HEADER` ではない。委譲先が実際に PageHeader を描くことまで
 * 下の守衛が確かめる。名指しの 1 組だけなので、新しい画面が「委譲です」と
 * 名乗って見出しを省く抜け道にはならない。
 */
const TRANSPARENT_HEADER_DELEGATES: ReadonlyArray<{
  page: string;
  delegate: string;
  why: string;
}> = [
  {
    page: 'CashEntryRoute',
    delegate: 'DailyCashSettlementPage',
    why: '日付つき旧URLの転送だけを担い、通常入口は見出しを持つ現金日結画面へ委譲する',
  },
];

const HEADER_DELEGATE_BY_PAGE = new Map(
  TRANSPARENT_HEADER_DELEGATES.map((entry) => [entry.page, entry]),
);

describe('見出しは全画面で共通の PageHeader を使う', () => {
  const pages = routedPages(appSrc);

  it('前提: App.tsx からルートが読めている（材料が空だと下の断言が空転する）', () => {
    // ⚠️ `?raw` が空文字を返すと `it.each` が 0 件になり、
    //    「全部合格」に化ける（lockedStateFace.guard が実際にそれで空転していた）。
    expect(appSrc.length).toBeGreaterThan(1000);
    expect(pages.length).toBeGreaterThanOrEqual(20);
  });

  it('許可リスト以外の全ページが PageHeader を使っている', async () => {
    const modules = import.meta.glob('../pages/*.tsx', { query: '?raw', import: 'default', eager: true }) as Record<
      string,
      string
    >;

    const missing: string[] = [];
    for (const page of pages) {
      if (ALLOWED.has(page)) continue;
      const key = Object.keys(modules).find((k) => k.endsWith(`/${page}.tsx`));
      expect(key, `${page}.tsx の中身が読めない`).toBeTruthy();
      const src = codeOnly(modules[key!]);
      if (/<PageHeader\b/.test(src)) continue;

      const delegation = HEADER_DELEGATE_BY_PAGE.get(page);
      if (delegation === undefined) {
        missing.push(page);
        continue;
      }

      const delegateKey = Object.keys(modules).find((k) => k.endsWith(`/${delegation.delegate}.tsx`));
      expect(delegateKey, `${page} の委譲先 ${delegation.delegate}.tsx が読めない`).toBeTruthy();
      expect(src, `${page} が ${delegation.delegate} を直接 import していない`).toMatch(
        new RegExp(`import\\s+${delegation.delegate}\\s+from\\s+['"]\\./${delegation.delegate}['"]`),
      );
      expect(src, `${page} が ${delegation.delegate} へ委譲していない`).toMatch(
        new RegExp(`<${delegation.delegate}\\b`),
      );
      expect(codeOnly(modules[delegateKey!]), `${delegation.delegate} が PageHeader を使っていない`)
        .toMatch(/<PageHeader\b/);
    }

    expect(missing, `PageHeader を使っていない画面: ${missing.join(', ')}`).toEqual([]);
  });

  it('許可リストの画面は実在するルートである（消えた画面を許可し続けない）', () => {
    for (const { page } of ALLOWED_WITHOUT_HEADER) {
      expect(pages, `許可リストの ${page} が App.tsx のルートに無い`).toContain(page);
    }
  });

  it('透過アダプタは実在するルートだけを名指しする', () => {
    for (const { page, why } of TRANSPARENT_HEADER_DELEGATES) {
      expect(why.trim().length, `${page} の委譲理由が無い`).toBeGreaterThan(0);
      expect(pages, `透過アダプタ ${page} が App.tsx のルートに無い`).toContain(page);
      expect(ALLOWED, `${page} を「見出し無し」と二重に許可してはならない`).not.toContain(page);
    }
  });

  it('ページが自前で BackButton を描いていない（PageHeader が唯一の入口）', async () => {
    const modules = import.meta.glob('../pages/*.tsx', { query: '?raw', import: 'default', eager: true }) as Record<
      string,
      string
    >;
    const offenders = Object.entries(modules)
      .filter(([k]) => !k.includes('.test.'))
      .filter(([, src]) => /<BackButton\b/.test(codeOnly(src)))
      .map(([k]) => k.split('/').pop());

    // ⚠️ 否定断言なので、材料が空だと無条件で通る。材料が本物であることを別に確かめる
    expect(Object.keys(modules).length).toBeGreaterThanOrEqual(20);
    expect(offenders, `ページが直接 BackButton を描いている: ${offenders.join(', ')}`).toEqual([]);
  });
});
