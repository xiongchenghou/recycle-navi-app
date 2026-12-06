import { describe, it, expect } from 'vitest';
import { PAGE_TRANSITIONS } from './pageTransition';
import { NAV_ENTRIES, CTA_ENTRY } from '../navConfig';
import indexCss from '../styles/index.css?raw';
import layoutSrc from '../components/Layout.tsx?raw';
import appSrc from '../App.tsx?raw';
import pageTransitionSrc from '../components/PageTransition.tsx?raw';
import mobileNavSrc from '../components/MobileBottomNav.tsx?raw';
import navIconsSrc from '../components/nav/navIcons.tsx?raw';
import { codeOnly, cssOnly, sourceMaterialProblems } from './testing/sourceGuards';
import type { MaterialOptions } from './testing/sourceGuards';

/**
 * ページ遷移エフェクトのガード。
 *
 * <p>ここで見るものは全部<b>「型検査も既存テストも通ってしまうのに、
 * 実機で人が見て初めて分かる」</b>種類の壊れ方である:</p>
 * <ul>
 *   <li>表に効果を足したが CSS を書き忘れ → 選んでも何も起きない</li>
 *   <li>設定画面に出す時間と CSS の実値が食い違う</li>
 *   <li>正方向へずらしてスクロールバーを一瞬出す → 開単画面が縦に揺れる</li>
 *   <li>fill-mode を付けて transform が残る → モーダルがずれ続ける</li>
 *   <li>Layout の分岐の片方だけ遷移が付く</li>
 *   <li>アイコン表への追加漏れ → 落ちずに「アイコンだけ無い」状態になる</li>
 * </ul>
 */

/** コメントを落とす。規約や理由の説明文に出てくる語で誤判定しないため */
// ⚠️ かつてここにも素朴なコメント除去の複製が居た。`accept="image/*"` を
//    コメント開始と誤認して真のコードを食べる形で、この画面の材料では
//    たまたま誤食が無かっただけ。土台は testing/sourceGuards へ集約した。
//    CSS に行コメントは無いので `url(//…)` を壊さない cssOnly を使う。

/** `@keyframes <name> { ... }` の中身を波括弧の対応で切り出す */
function keyframeBody(css: string, name: string): string | null {
  const head = css.indexOf(`@keyframes ${name}`);
  if (head < 0) return null;
  let i = css.indexOf('{', head);
  if (i < 0) return null;
  let depth = 0;
  const start = i;
  for (; i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}' && --depth === 0) return css.slice(start + 1, i);
  }
  return null;
}

const CSS = cssOnly(indexCss);
const EFFECTS = PAGE_TRANSITIONS.filter(t => t.className !== '');

describe('前提: 材料とコメント除去が壊れていない', () => {
  // ⚠️ `index.css?raw` が空文字で返ると、この下の否定断言は全部「合格」に化ける
  //    （lockedStateFace.guard.test.ts が実際にそれで空転していた）。
  //    材料が本当に載っているかを先に確かめる。
  // PageTransition.tsx は 60 行ほどの小さな部品で、しかも注釈のほうが長い
  //（実測 1,922 → 790 文字＝41%）。目減りの見張りは煙感知器で、本命は
  // sourceMaterialProblems が見る「誤食区間の中身が残っているか」のほう。
  it.each([
    ['index.css', indexCss, { strip: cssOnly }],
    ['Layout.tsx', layoutSrc, {}],
    ['App.tsx', appSrc, {}],
    ['PageTransition.tsx', pageTransitionSrc, { minLength: 500, minKeepRatio: 0.35 }],
    ['MobileBottomNav.tsx', mobileNavSrc, {}],
  ] as ReadonlyArray<[string, string, MaterialOptions]>)(
    '%s が読めていて、除去でコードが消えていない',
    (name, src, opts) => {
      expect(sourceMaterialProblems(name, src, opts)).toEqual([]);
    },
  );
});

describe('効果表と CSS が食い違わない', () => {
  it.each(EFFECTS.map(t => [t.id, t.className, t.durationMs] as const))(
    '%s: keyframes と class 規則が CSS に在る',
    (_id, className) => {
      const name = className.replace(/^\./, '');
      expect(keyframeBody(CSS, name), `@keyframes ${name} が無い`).not.toBeNull();
      expect(CSS.includes(`.${className}`), `.${className} の規則が無い`).toBe(true);
    },
  );

  it.each(EFFECTS.map(t => [t.id, t.className, t.durationMs] as const))(
    '%s: 設定画面に出す時間と CSS の実値が一致する',
    (_id, className, durationMs) => {
      const m = new RegExp(`\\.${className}\\s*\\{\\s*animation:\\s*${className}\\s+(\\d+)ms`).exec(CSS);
      expect(m, `.${className} の animation 宣言が読めない`).not.toBeNull();
      expect(Number(m![1])).toBe(durationMs);
    },
  );

  it('CSS 側に表から消えた pt-* が残っていない（死んだ CSS を残さない）', () => {
    const known = new Set(EFFECTS.map(t => t.className));
    const found = new Set(Array.from(CSS.matchAll(/@keyframes\s+(pt-[a-z0-9-]+)/g)).map(m => m[1]));
    for (const name of found) {
      expect(known.has(name), `CSS に ${name} が在るが効果表に無い`).toBe(true);
    }
  });
});

describe('向きの規則 — 正方向へはみ出さない', () => {
  /*
   * 動く枠の親（Layout の main）は overflow:auto。下・右へずらすと可滚动区域が
   * 広がり、その数百 ms だけスクロールバーが出る。正好一屏の開単画面では縦揺れになる。
   * 実測: translateY(+10px) → scrollHeight 200→210 / translateX(+26px) → scrollWidth 400→426。
   */
  it.each(EFFECTS.map(t => [t.id, t.className] as const))('%s は負方向・内向きだけ', (_id, className) => {
    const body = keyframeBody(CSS, className)!;

    for (const m of body.matchAll(/translate([XY])\(\s*(-?[\d.]+)px\s*\)/g)) {
      expect(Number(m[2]), `translate${m[1]}(${m[2]}px) は正方向 — 負値か 0 にすること`).toBeLessThanOrEqual(0);
    }
    for (const m of body.matchAll(/(?<!\w)scale\(\s*([\d.]+)\s*\)/g)) {
      expect(Number(m[1]), `scale(${m[1]}) は外向き — 1 以下にすること`).toBeLessThanOrEqual(1);
    }
  });
});

describe('残留の規則 — fill-mode を付けない', () => {
  /*
   * 終端に transform / filter / clip-path が残ると、その要素は
   * position:fixed の包含ブロックであり続ける。src/pages に fixed inset-0 が多数あり、
   * components/ui/Modal.tsx は意図的に portal 化していないので、残留＝モーダルの恒久的なずれ。
   * 遅延が無いので backwards は元々不要。
   */
  it.each(EFFECTS.map(t => [t.id, t.className] as const))('%s の宣言に forwards / both が無い', (_id, className) => {
    const m = new RegExp(`\\.${className}\\s*\\{([^}]*)\\}`).exec(CSS);
    expect(m, `.${className} の規則が読めない`).not.toBeNull();
    expect(/\b(forwards|both)\b/.test(m![1]), `.${className} に fill-mode が付いている`).toBe(false);
  });
});

describe('配色憲法 — 遷移は「動き」であって「色」ではない', () => {
  it.each(EFFECTS.map(t => [t.id, t.className] as const))('%s の keyframes に色が出てこない', (_id, className) => {
    const body = keyframeBody(CSS, className)!;
    for (const banned of ['#', 'rgb', 'hsl', 'background', 'color:', 'border']) {
      expect(body.includes(banned), `@keyframes ${className} に ${banned} が居る`).toBe(false);
    }
  });
});

describe('無障碍 — 動きを減らす設定で全部止まる', () => {
  it('prefers-reduced-motion のブロックが全効果を列挙している', () => {
    const m = /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*?)\n\}/g;
    const blocks = Array.from(CSS.matchAll(m)).map(x => x[1]);
    expect(blocks.length, 'reduced-motion のブロックが無い').toBeGreaterThan(0);
    const all = blocks.join('\n');
    for (const t of EFFECTS) {
      expect(all.includes(`.${t.className}`), `reduced-motion に .${t.className} が無い`).toBe(true);
    }
  });
});

describe('組み立ての形 — JSX に埋めた前提を固定する', () => {
  const layout = codeOnly(layoutSrc);
  const app = codeOnly(appSrc);
  const pt = codeOnly(pageTransitionSrc);

  it('Layout の出口タグは1個だけ（分岐の片方だけ遷移が付く事故を防ぐ）', () => {
    expect((layout.match(/<Outlet\b/g) ?? []).length).toBe(1);
    expect(layout.includes('<PageTransition>')).toBe(true);
  });

  it('App の Suspense は6個だけ（Layout 配下は PageTransition が一括で持つ）', () => {
    // 残ってよいのは Layout の外側の6本 — /change-password、/set-pin、/counter、/counter-screen、/field、/trend。
    // 前の2つは PinGate/ProtectedRoute の外殻で、hasPin=false の段階でも到達できる必要がある。
    // 🔴 /counter（受付端末・V93）は**そもそも操作員の画面ではない** —— 設備資格だけで動き、
    //    JWT も PIN も持たない。Layout の配下へ入れると無人の iPad が 3 分で施錠され、
    //    客の前で PIN を聞く（`PinGate` の既定 180 秒）。
    // /counter-screen（OCR 画面を観る別窓・2026-10-16）は柜台の横に開きっぱなしにする小窓。
    //    PinGate に入れると 3 分で施錠され、客が止まった瞬間を見逃す（認証と役割は通常どおり）。
    // /field（外場モード・2026-10-18）は操場の平板。操作員の JWT も PIN も持たず、資格は外場の
    //    デバイス鍵だけ（/counter と同じ理由で Layout の外）。本番の版は本物（FieldLiveRoute・10-21 切替）、偽データの見本は開発サーバーだけ。
    // /trend（お客様に見せる相場の頁・2026-11-19）はログインなしで開く公開頁。操作員の JWT も PIN も持たない客の手機で
    //    開くので Layout の外（/counter と同じ理由）。叩くのは公開口 /public/metal-trend だけ。
    // /emergency-lock（緊急ロック・裁定 300・2026-11-20）は特別アカウント専用の 1 画面。ロック中に他の画面へ行かせず、
    //    PIN の関も挟まない（ロックを押すのに PIN を聞かない）ので Layout の外。/emergency-recover はログイン不要の公開頁。
    expect((app.match(/<Suspense\b/g) ?? []).length).toBe(8);
  });

  it('PageTransition は Suspense が外・key 付き div が内', () => {
    // 逆にすると、初回訪問でアニメーションが Spinner に乗り、本体は無音で差し替わる。
    const s = pt.indexOf('<Suspense');
    const k = pt.indexOf('key={pathname}');
    expect(s, '<Suspense が無い').toBeGreaterThanOrEqual(0);
    expect(k, 'key={pathname} が無い').toBeGreaterThanOrEqual(0);
    expect(s).toBeLessThan(k);
  });

  it('key は pathname だけ — location.key / search を混ぜない', () => {
    // TransactionHistory は自分のマウント直後に setSearchParams(replace) で URL を書き換える。
    // それらを key に含めると自分自身を即座に再マウントして本地 state を捨てる。
    expect(pt.includes('location.key')).toBe(false);
    expect(pt.includes('location.search')).toBe(false);
  });

  it('内枠は h-full — min-h-full にすると開単画面の一屏が潰れる', () => {
    // main は flex-1 + overflow-auto で高さが確定している。h-full ならその高さが
    // 百分率の連鎖で NewSlip → SlipForm まで伝わる。min-height では連鎖が切れる。
    expect(pt.includes('h-full')).toBe(true);
    expect(pt.includes('min-h-full')).toBe(false);
  });
});

describe('アイコン表に漏れが無い', () => {
  // icons[iconKey] は見つからなくても落ちない（アイコンが出ないだけ）ので、
  // 誰かが守らないと「アイコンだけ静かに消える」。
  //
  // ⚠️ **この守衛は 2026-08-18 に射程が変わった。**
  // 以前は「Layout と MobileBottomNav の**両方**に鍵が在ること」を見ていた。
  // つまり**複製が在ることを前提に、複製どうしのズレ**を見張っていた
  //（当時の注釈自身が「2つの表が別ファイルに在るのが漂移の元」と書いている）。
  // 表を `components/nav/navIcons.tsx` に一本化したので、見張るべきは
  // **唯一の表に全部の鍵が在るか**だけになった。複製は原理的に発生しない。
  it.each([...NAV_ENTRIES, CTA_ENTRY].map(e => [e.to, e.iconKey] as const))(
    '%s の iconKey が唯一の表に在る',
    (_to, iconKey) => {
      expect(
        new RegExp(`^\\s{2}${iconKey}:\\s*\\(`, 'm').test(navIconsSrc),
        `navIcons.tsx に ${iconKey} が無い`,
      ).toBe(true);
    },
  );

  it('表は 1 つだけ — ナビの部品が自前のアイコン表を持ち直していない', () => {
    // 一本化を元に戻す（＝どちらかのファイルに表を生やす）と赤くなる。
    // 「片方だけ直して見た目が割れる」のが以前の壊れ方だった。
    //
    // ⚠️ 狙いは **SVG を値に持つ表**だけ。`Record<string, ReactNode>` /
    //    `Record<string, React.JSX.Element>` が 2 表の実際の形だった。
    //    最初 `Record<` まで緩く書いたら `positionIcons: Record<SidebarPosition, string>`
    //    （サイドバー位置の矢印文字）を巻き込んで赤くなった —— 別物である。
    const NAV_ICON_TABLE = /const\s+\w+\s*:\s*Record<\s*string\s*,\s*(ReactNode|React\.JSX\.Element|JSX\.Element)\s*>/;
    expect(codeOnly(layoutSrc)).not.toMatch(NAV_ICON_TABLE);
    expect(codeOnly(mobileNavSrc)).not.toMatch(NAV_ICON_TABLE);
    // ⚠️ 否定断言なので、材料が空だと無条件に通ってしまう。材料が本物であることを別に確かめる
    expect(codeOnly(layoutSrc).length).toBeGreaterThan(5000);
    expect(codeOnly(mobileNavSrc).length).toBeGreaterThan(2000);
    expect(navIconsSrc).toContain('export const NAV_ICONS');
  });
});
