import { describe, it, expect } from 'vitest';
import {
  DEFAULT_NAV_ORDER, DEFAULT_MOBILE_ORDER, DEFAULT_NAV_PREFS,
  resolveNavPrefs, resolveEffectiveNavPrefs, withPersonalNavChannel,
  orderedNavEntries, splitNav, mobileTabEntries, mobileMoreEntries,
} from './navPrefs';
import { CTA_ENTRY, NAV_ENTRIES, visibleEntries, type NavEntry } from './navConfig';
import { LOCALES, translate } from './i18n';

const ROLES = ['ADMIN', 'OPERATOR', null] as const;

/**
 * 底部タブ 1 マスに入る<b>幅の予算</b>。
 *
 * <p>375px を 5 分割すると 1 マス 75px。12px の文字なら全角 4 文字・半角 8 文字が限界なので、
 * <b>全角 = 2 / 半角 = 1</b> で数えて 8 を上限にする。日本語だけを見ていた頃の
 * 「4 文字以内」と<b>全角では完全に同値</b>で、緩めてはいない。</p>
 *
 * <p>⚠️ <b>文字数で数えると英語が素通りする。</b> 'Customers'(9) は 4 文字を超えるのに
 * <b>日本語しか見ていなければテストは緑のまま</b>で、実機でだけ溢れる。
 * だから予算は幅で持ち、三言語すべてを回す。</p>
 *
 * <p>⚠️ <b>「既定の 4 タブ」だけを見ても素通りする。</b> かつてこの予算は
 * `mobileTabEntries(role)` を<b>prefs 無し</b>で呼んで検査していた ——
 * つまり既定の 4 件しか見ておらず、残り 20 項目は一度も測られていなかった。
 * 実際に 'Web Price'(9) / 'Cash Ledger'(11) / 'Cash Status'(11) / 'Scrap Sale'(10) が
 * <b>予算超過のままテスト緑</b>で在った。並びは利用者が `NavOrderEditor` で変えられ
 * （`AppearanceSettingsPage` の手機側は `cutoff={4}`）、<b>どの項目も上位 4 枠へ運べる</b>。
 * だから検査対象は「既定の 4 件」ではなく「<b>底部タブへ運べる全項目</b>」。</p>
 */
const TAB_WIDTH_BUDGET = 8;

/**
 * 2 幅と数える文字（漢字・かな・ハングル・全角記号）。それ以外は 1 幅。
 *
 * ⚠️ 「半角の集合」を書くと制御文字 `\u0000` を含めることになり ESLint(`no-control-regex`)
 * に触れる。<b>広いほうを列挙する</b>と制御文字に触れずに同じ判定ができる。
 */
const FULL_WIDTH =
  /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6]/;

function displayWidth(text: string): number {
  return [...text].reduce((w, ch) => w + (FULL_WIDTH.test(ch) ? 2 : 1), 0);
}

/**
 * 画面が保存するのと同じ形（＝全項目入りの並び）で、指定を先頭へ持ってくる。
 *
 * ⚠️ **一部だけの並びを渡すと違う意味になる。** `mergeColumnOrder` は
 * 欠けている項目を「既定でその直前にある項目の直後」へ挿し戻すので、
 * `['/cash','/payables']` は「この 2 つが先頭」ではなく「この 2 つの位置だけ動かす」になる。
 * その仕様は下の it で別に固定している。
 */
function moveToFront(keys: string[]): string[] {
  return [...keys, ...DEFAULT_NAV_ORDER.filter(k => !keys.includes(k))];
}

/**
 * <b>底部タブに出うる項目</b> = CTA + そのロールで見える全ナビ項目。
 *
 * <p>「既定の 4 件」ではない。並べ替え画面はこのロールで見える項目を<b>全部</b>つまませ、
 * 上位 4 件がそのまま底部タブになる。だから <b>1 項目でも溢れる名前を持っていたら、
 * それを 1 番目へ運んだ利用者の画面だけが崩れる</b>。</p>
 */
function tabCandidates(role: string | null): NavEntry[] {
  return [CTA_ENTRY, ...visibleEntries(role)];
}

/** 手機の並び（全部入り）の先頭へ 1 項目を持ってくる。画面が保存するのと同じ形 */
function mobileFront(key: string): string[] {
  return [key, ...DEFAULT_NAV_ORDER.filter(k => k !== key)];
}

/**
 * <b>1 マスに入らないと分かっている項目の登録簿</b>（＝短名 `shortLabelKey` を持たない項目）。
 *
 * <p><b>穴を塞いだのではなく、穴の輪郭を機械で固定している</b> —— 下の登録簿テストが
 * 「溢れる項目の集合はちょうどこれ」を断言するので、
 * <b>新しい項目を短名なしで足すと赤くなる</b>し、
 * <b>どれかに短名を付けて直したら登録簿から外さないと赤くなる</b>（＝一方通行で縮む）。</p>
 *
 * <p>塞ぎ方は `navConfig.ts` に `shortLabel` / `shortLabelKey` を足し、
 * 三言語の locale に短名を入れること。<b>予算 8 を緩めることではない。</b></p>
 *
 * <p>2026-09-01 に最後の 8 件（/sync-health・/tax-reports・設定 6 画面）へ短名を付け、
 * 登録簿は<b>空になった</b>。空のままが正常 —— 項目を短名なしで足すと即座に赤くなる。</p>
 */
const KNOWN_UNFIT_TABS: readonly string[] = [];

describe('DEFAULT_NAV_ORDER — 既定は「今日の挙動」の固定点', () => {
  it('全項目 + CTA を過不足なく 1 回ずつ含む', () => {
    const expected = [CTA_ENTRY.to, ...NAV_ENTRIES.map(e => e.to)].sort();
    expect([...DEFAULT_NAV_ORDER].sort()).toEqual(expected);
    expect(new Set(DEFAULT_NAV_ORDER).size).toBe(DEFAULT_NAV_ORDER.length);
  });

  it('⭐ ADMIN の既定4タブ: 顧客・履歴・売上・伝票（大王 2026-08-17 の裁定）', () => {
    // 手機の用途＝顧客に写真を足す／注文照会／売上と財務を見る。開単は PC なので4番目
    expect(mobileTabEntries('ADMIN').map(e => e.to))
      .toEqual(['/customers', '/history', '/dashboard', '/new-slip']);
  });

  it('⭐ OPERATOR は売上が見えないので、次の可視項目が繰り上がる', () => {
    expect(mobileTabEntries('OPERATOR').map(e => e.to))
      .toEqual(['/customers', '/history', '/new-slip', '/cash']);
  });

  it('role=null でも fail-closed のまま4つ揃う', () => {
    expect(mobileTabEntries(null)).toHaveLength(4);
    expect(mobileTabEntries(null).map(e => e.to)).not.toContain('/dashboard');
  });

  it('⭐ 既定4タブの短名は日本語の正本（navConfig の label 列）でも 1 マスに収まる', () => {
    // 画面に出るのは訳語だが、`label` / `shortLabel` は純関数が読む正本なのでこちらも測る
    for (const role of ROLES) {
      for (const e of mobileTabEntries(role)) {
        const shown = e.shortLabel ?? e.label;
        expect(displayWidth(shown), `${e.to} = ${shown}`).toBeLessThanOrEqual(TAB_WIDTH_BUDGET);
      }
    }
  });

  /*
   * ⭐ ここが本体。<b>既定の 4 件ではなく「底部タブへ運べる全項目」</b>を、
   * <b>実際に prefs で先頭へ運んで</b>三言語すべて同じ予算で測る。
   * 既定ロケールは zh-CN なので、ここを回さないと<b>既定の言語がまさに未検査</b>になる。
   *
   * ⚠️ `mobileTabEntries(role)` を prefs 無しで呼ぶと既定の 4 件しか出てこない。
   * それが「テスト緑のまま英語の短名が 4 つ溢れていた」正体だったので、
   * <b>並べ替えを経由することそのものを検査の一部にしてある</b>
   * （運べていなければ `tabs[0]` の断言で落ちる）。
   */
  it.each([...LOCALES])('⭐ %s — 底部タブへ運べる項目は「どれを 1 番目にしても」1 マスに収まる', (locale) => {
    const covered = new Set<string>();
    for (const role of ROLES) {
      for (const e of tabCandidates(role)) {
        if (KNOWN_UNFIT_TABS.includes(e.to)) continue;  // 登録簿は下の it が別途固定する
        // 利用者が並べ替えて 1 番目に置いた状態を、実際に prefs で作る
        const prefs = resolveNavPrefs({ mobileOrder: mobileFront(e.to) });
        const tabs = mobileTabEntries(role, prefs);
        expect(tabs[0].to, `${role}: ${e.to} を底部タブの先頭へ運べていない`).toBe(e.to);

        const shown = translate(locale, e.shortLabelKey ?? e.labelKey);
        expect(shown, `${locale} ${e.to}`).not.toBe('');
        expect(displayWidth(shown), `${locale} ${e.to} = ${shown}`)
          .toBeLessThanOrEqual(TAB_WIDTH_BUDGET);
        covered.add(e.to);
      }
    }
    // ⭐ 反証: 既定の 4 件しか回らない形に退化したら、この集合が痩せて落ちる
    // 外場の開関で出る項目（requiresFeature）は手機のタブには出ない（開関を知らない）ので母数から除く
    const expected = [CTA_ENTRY.to, ...NAV_ENTRIES.filter(e => !e.requiresFeature).map(e => e.to)]
      .filter(to => !KNOWN_UNFIT_TABS.includes(to));
    expect([...covered].sort()).toEqual([...expected].sort());
  });

  it('⭐ 1 マスに入らない項目は登録簿とちょうど一致する（増やせない・直したら外す）', () => {
    const all = [CTA_ENTRY, ...NAV_ENTRIES];
    const unfit = all
      .filter(e => LOCALES.some(
        l => displayWidth(translate(l, e.shortLabelKey ?? e.labelKey)) > TAB_WIDTH_BUDGET,
      ))
      .map(e => e.to);
    expect(unfit.sort()).toEqual([...KNOWN_UNFIT_TABS].sort());

    // ⭐ 反証: 溢れているのは「短名を持っていない」項目だけ。
    //    短名を持つ項目が 1 つでも溢れていたら、それは登録簿ではなく直すべき欠陥。
    for (const to of KNOWN_UNFIT_TABS) {
      expect(all.find(e => e.to === to)?.shortLabelKey, `${to} は短名を持っている`).toBeUndefined();
    }
  });

  it('⭐ 幅の数え方そのものの反証（全角=2・半角=1）', () => {
    // 全角 4 文字 = 予算ちょうど。日本語だけを見ていた頃の「4 文字以内」と同値であることの証拠
    expect(displayWidth('現金状況')).toBe(8);
    // 半角 9 文字は予算超過 —— 'Customers' をそのまま短名にすると溢れる、を数式で示す
    expect(displayWidth('Customers')).toBe(9);
    expect(displayWidth('Cash')).toBe(4);
  });

  it('固定タブは常に4つ以下（旧 navConfig.test.ts から引き継ぎ）', () => {
    for (const role of ROLES) expect(mobileTabEntries(role).length).toBeLessThanOrEqual(4);
  });
});

describe('resolveNavPrefs — 壊れた値は必ず既定へ倒す', () => {
  it.each([
    ['null', null],
    ['undefined', undefined],
    ['数値', 42],
    ['文字列', 'order'],
    ['配列', ['/history']],
    ['order が無い', {}],
    ['order が文字列', { order: '/history' }],
    ['order が数値配列', { order: [1, 2, 3] }],
  ])('%s → 既定の並び', (_label, raw) => {
    expect(resolveNavPrefs(raw).order).toEqual([...DEFAULT_NAV_ORDER]);
  });

  it('知らないパスは捨てる', () => {
    const r = resolveNavPrefs({ order: ['/history', '/nope', '/customers'] });
    expect(r.order).not.toContain('/nope');
    // ⭐ 否定断言の反証: 知っているパスは残っている（空配列で通り抜けないこと）
    expect(r.order).toContain('/history');
    expect(r.order).toContain('/customers');
  });

  it('⭐ どう壊れていても、集合は必ず既定と一致する（項目が 1 つも失われない）', () => {
    const cases: unknown[] = [
      { order: [] },
      { order: ['/history'] },
      { order: ['/history', '/history', '/history'] },
      { order: ['/zzz', '/yyy'] },
      { order: [...DEFAULT_NAV_ORDER].reverse() },
    ];
    for (const raw of cases) {
      expect([...resolveNavPrefs(raw).order].sort()).toEqual([...DEFAULT_NAV_ORDER].sort());
    }
  });

  it('保存した順序は尊重される', () => {
    const r = resolveNavPrefs({ order: ['/cash', '/history'] });
    expect(r.order.indexOf('/cash')).toBeLessThan(r.order.indexOf('/history'));
  });
});

describe('C06 — 個人端末と全社既定を混ぜない', () => {
  const companyDesktop = [
    '/cash', '/history', ...DEFAULT_NAV_ORDER.filter(key => !['/cash', '/history'].includes(key)),
  ];
  const companyMobile = [
    '/history', '/customers', ...DEFAULT_NAV_ORDER.filter(key => !['/history', '/customers'].includes(key)),
  ];

  it('個人設定が無い側だけ全社既定を使う', () => {
    const prefs = resolveEffectiveNavPrefs(
      { order: ['/customers', ...DEFAULT_NAV_ORDER.filter(key => key !== '/customers')] },
      { order: companyDesktop, mobileOrder: companyMobile },
    );
    expect(prefs.order[0]).toBe('/customers');
    expect(prefs.mobileOrder?.slice(0, 2)).toEqual(['/history', '/customers']);
  });

  it('PC の個人順を初めて変えても、手機の全社既定を個人値として凍結しない', () => {
    const personal = withPersonalNavChannel(null, 'order', companyDesktop);
    expect(personal.order).toEqual(companyDesktop);
    expect(personal).not.toHaveProperty('mobileOrder');
    expect(resolveEffectiveNavPrefs(personal, { mobileOrder: companyMobile }).mobileOrder?.[0])
      .toBe('/history');
  });

  it('全社既定に ADMIN 項目が先頭で入っても OPERATOR には出さない', () => {
    const prefs = resolveEffectiveNavPrefs(null, {
      order: ['/dashboard', '/tax-reports', ...DEFAULT_NAV_ORDER],
      mobileOrder: ['/dashboard', '/tax-reports', ...DEFAULT_MOBILE_ORDER],
    });
    const operatorPaths = orderedNavEntries('OPERATOR', prefs, { includeCta: true }).map(entry => entry.to);
    expect(operatorPaths).not.toContain('/dashboard');
    expect(operatorPaths).not.toContain('/tax-reports');
    expect(operatorPaths).toContain('/new-slip');
    expect(operatorPaths).toContain('/history');
  });
});

describe('orderedNavEntries — CTA の扱いが 2 画面で違う', () => {
  it('既定（PC 横バー用）では CTA を含まない', () => {
    for (const role of ROLES) {
      expect(orderedNavEntries(role).map(e => e.to)).not.toContain(CTA_ENTRY.to);
      // 反証: 中身は空ではない
      expect(orderedNavEntries(role).length).toBeGreaterThan(0);
    }
  });

  it('includeCta を立てると（手機タブ用）先頭に CTA が来る', () => {
    expect(orderedNavEntries('ADMIN', DEFAULT_NAV_PREFS, { includeCta: true })[0].to).toBe(CTA_ENTRY.to);
  });

  it('ロールで見えない項目は出てこない', () => {
    const ops = orderedNavEntries('OPERATOR').map(e => e.to);
    expect(ops).not.toContain('/dashboard');
    expect(ops).toContain('/history');
  });

  it('role が null なら roles 付きは全部落ちる（fail-closed）', () => {
    const none = orderedNavEntries(null).map(e => e.to);
    expect(none).not.toContain('/dashboard');
    expect(none).not.toContain('/settings/operators');
    expect(none).toContain('/history');
  });
});

describe('splitNav — 一つも消えないことが本体', () => {
  it('⭐ どんな capacity でも bar ∪ menu は可視項目と過不足なく一致する', () => {
    for (const role of ROLES) {
      const all = visibleEntries(role).map(e => e.to).sort();
      for (const cap of [0, 1, 3, 7, 20, 999, -5, NaN]) {
        const { bar, menu } = splitNav(role, cap);
        const got = [...bar, ...menu].map(e => e.to);
        expect(got.sort()).toEqual(all);
        expect(new Set(got).size).toBe(got.length); // 重複なし
      }
    }
  });

  it('capacity 0 なら全部「その他」へ', () => {
    const { bar, menu } = splitNav('ADMIN', 0);
    expect(bar).toHaveLength(0);
    expect(menu.length).toBe(visibleEntries('ADMIN').length);
  });

  it('capacity が負や NaN でも 0 として扱う（＝溢れさせない側）', () => {
    expect(splitNav('ADMIN', -3).bar).toHaveLength(0);
    expect(splitNav('ADMIN', NaN).bar).toHaveLength(0);
  });

  it('bar は並びの先頭から取る', () => {
    // 画面から保存されるのは常に「全部入りの並び」。先頭 2 つを入れ替えた形を作る。
    const prefs = resolveNavPrefs({ order: moveToFront(['/cash', '/payables']) });
    expect(splitNav('ADMIN', 2, prefs).bar.map(e => e.to)).toEqual(['/cash', '/payables']);
  });
});

describe('⭐ 手機と PC は別の並びを持てる（同じ人が端末ごとに違う仕事をしている）', () => {
  it('⭐ PC の並びだけを変えても、手機は動かない（2本が独立していることの本体）', () => {
    const prefs = resolveNavPrefs({ order: moveToFront(['/cash', '/payables']) });
    // PC は変わる
    expect(splitNav('ADMIN', 2, prefs).bar.map(e => e.to)).toEqual(['/cash', '/payables']);
    // 手機は既定のまま（PC の並びが漏れてこない）
    expect(mobileTabEntries('ADMIN', prefs)[0].to).toBe('/customers');
  });

  it('mobileOrder を明示しなければ、手機は大王が決めた既定へ倒れる', () => {
    expect(resolveNavPrefs({ order: [...DEFAULT_NAV_ORDER] }).mobileOrder)
      .toEqual([...DEFAULT_MOBILE_ORDER]);
  });

  it('mobileOrder を入れると、手機だけ別の並びになり PC は動かない', () => {
    const prefs = resolveNavPrefs({
      order: moveToFront(['/cash', '/payables']),          // PC は開単まわり
      mobileOrder: moveToFront(['/customers', '/history']), // 手機は写真と注文照会
    });
    expect(mobileTabEntries('ADMIN', prefs).slice(0, 2).map(e => e.to)).toEqual(['/customers', '/history']);
    expect(splitNav('ADMIN', 2, prefs).bar.map(e => e.to)).toEqual(['/cash', '/payables']);
  });

  it('mobileOrder が壊れていても手機の既定へ倒れるだけで、項目は失われない', () => {
    const prefs = resolveNavPrefs({ order: [...DEFAULT_NAV_ORDER], mobileOrder: 'こわれた' });
    expect(prefs.mobileOrder).toEqual([...DEFAULT_MOBILE_ORDER]);
    expect([...(prefs.mobileOrder ?? [])].sort()).toEqual([...DEFAULT_NAV_ORDER].sort());
  });

  it('⭐ 手機側でも「タブ + その他」で可視項目が過不足なく 1 回ずつ', () => {
    for (const role of ROLES) {
      const all = visibleEntries(role).map(e => e.to).sort();
      const got = [
        ...mobileTabEntries(role).filter(e => e.to !== CTA_ENTRY.to),
        ...mobileMoreEntries(role),
      ].map(e => e.to);
      expect(got.sort()).toEqual(all);
      expect(new Set(got).size).toBe(got.length);
    }
  });
});

describe('mobileTabEntries — 手機の底部タブ', () => {
  it('既定は 4 件', () => {
    expect(mobileTabEntries('ADMIN')).toHaveLength(4);
    expect(mobileTabEntries('OPERATOR')).toHaveLength(4);
  });

  it('利用者が手機の並びを変えたら、そのとおりに出る', () => {
    const prefs = resolveNavPrefs({ mobileOrder: moveToFront(['/cash', '/new-slip', '/customers', '/ledger']) });
    expect(mobileTabEntries('ADMIN', prefs).map(e => e.to))
      .toEqual(['/cash', '/new-slip', '/customers', '/ledger']);
  });

  it('⭐ 後からメニュー項目が増えても、利用者の並びは既定へ戻らない（末尾送りにもしない）', () => {
    // 「/ledger・/products・/price-center がまだ無かった頃に保存された並び」を再現する
    const addedLater = ['/ledger', '/products', '/price-center'];
    const saved = DEFAULT_NAV_ORDER.filter(k => !addedLater.includes(k));
    const r = resolveNavPrefs({ order: [...saved] });

    expect(r.order).toHaveLength(DEFAULT_NAV_ORDER.length);
    // 既定でひとつ前にある項目の直後へ入る（末尾ではない）
    // 既定の並びで /products の直前は /customer-follow（2026-11-21 お客様フォローを顧客管理の真下へ足した）
    expect(r.order.indexOf('/products')).toBe(r.order.indexOf('/customer-follow') + 1);
    expect(r.order.indexOf('/price-center')).toBe(r.order.indexOf('/products') + 1);
    expect(r.order.indexOf('/ledger')).toBe(r.order.indexOf('/price-center') + 1);
    // 反証: 保存されていた並び自体は保たれている
    expect(r.order.indexOf('/new-slip')).toBeLessThan(r.order.indexOf('/history'));
  });

  it('count を変えれば数も変わる（PC 側と同じ並びを使い回せる）', () => {
    expect(mobileTabEntries('ADMIN', DEFAULT_NAV_PREFS, 2)).toHaveLength(2);
    expect(mobileTabEntries('ADMIN', DEFAULT_NAV_PREFS, 0)).toHaveLength(0);
  });
});
