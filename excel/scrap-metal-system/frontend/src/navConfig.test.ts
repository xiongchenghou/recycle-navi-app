import { describe, it, expect, vi } from 'vitest';
import {
  NAV_ENTRIES,
  ROUTE_ENTRIES,
  CTA_ENTRY,
  AREA_TITLES,
  AREA_TITLE_KEYS,
  visibleEntries,
  visibleGroups,
  landingPath,
  currentLandingPath,
  MOBILE_LANDING_MAX_WIDTH,
  canAccess,
  MENU_GROUP_PATHS,
} from './navConfig';
import { jaJP } from './i18n/locales/ja-JP';
import appSrc from './App.tsx?raw';

/**
 * ナビゲーション唯一ソースの角色過濾テスト（F6）
 *
 * これまで導航には一切のテスト保護が無く、メニュー定数 2 份 × 描画分岐 5 系統の
 * 漂移で「片方だけ隠れて片方に漏れる」缺口が実際に 2 件出ていた。
 * ここでは唯一ソースの角色矩阵そのものを固定する。
 */

describe('navConfig — 前台/後台の権限線', () => {
  it('OPERATOR は日常業務と仕入記録を使え、他の経営数字・ADMIN 設定・マスタは見えない', () => {
    // 外場の開関が開いている想定で全項目を固定する（閉じている間は隠れる＝navConfig.fieldFeature.test.ts）
    const tos = visibleEntries('OPERATOR', { field: true }).map(e => e.to);
    expect(tos).toEqual([
      '/history',
      '/scale-history',
      '/customers',
      // 価格に敏感なお客様の引き留め（裁定 306〔仮番〕）— 電話をかけ記録するのは店の全員
      '/customer-follow',
      '/products',
      '/price-center',
      '/cash',
      // 出納帳の月次査帳 — /cash の範囲表示と同じものを読む仕事なので同じ線
      '/ledger',
      // 後日払いの未払い一覧 — 支払うのは出納帳へ記入と同じく全操作員（大王 2026-09-27）
      '/pay-later',
      // 小口現金は経費の日常記録 — 経費入力は元々 現金管理(OPERATOR可)に居たので同じ線
      '/petty-cash',
      '/payables',
      '/sync-health',
      '/field-work',
      // 客に見せる相場の頁（大王 2026-11-20）: ログインの外の公開頁なので全員。新しいタブで開く
      '/trend',
      // 仕入記録は現場担当者が自分で仕入量と元伝票を確認する業務画面
      '/purchase-matrix',
      // 別収費用（裁定 138〔仮番〕）: 本日の袋の額は全員が見る（他の日・CSV は後端で ADMIN だけ）
      '/off-slip-charges',
      // 外観設定は各自の見た目の好み — 全ロールに開いている
      '/settings/appearance',
      '/settings/remarks',
      // PIN は各自が自分のものを管理するので全ロールに開く。ADMIN 専用ではない点に注意 —
      // ここを roles:['ADMIN'] にすると従業員が自分の PIN を変えられない。
      // ⚠️「会社としてどの画面を守るか」は別項目 /settings/pin-policy（ADMIN 限定）。
      '/settings/pin',
      // 今日の受付（V123・BOARD #66）: 朝の「営業開始」は現場の操作員が押す。後端 /counter/shifts も ADMIN・OPERATOR
      '/settings/counter-today',
      // 特典（大王 2026-10-25）: 品切れの開閉は現場の操作員も。追加・並べ替え・動画は後端 /counter-perks で ADMIN だけ
      '/settings/counter-perks',
    ]);
    // CTA(伝票入力)は別枠で常に見える
  });

  it('ADMIN は全項目が見える', () => {
    expect(visibleEntries('ADMIN', { field: true })).toHaveLength(NAV_ENTRIES.length);
  });

  it('ADMIN 専用は経営数字と設定とマスタ管理', () => {
    const adminOnly = NAV_ENTRIES.filter(e => e.roles?.length === 1 && e.roles[0] === 'ADMIN')
      .map(e => e.to);
    expect(adminOnly).toEqual([
      // OCR 端末の画面の実況（大王 2026-10-16）。メニューは ADMIN だけ、ルートは受付 PC のボタン用に OPERATOR も通す
      '/counter-screen',
      '/dashboard',
      '/reports',
      // OCR 利用統計（大王 2026-10-18）: 客の操作の記録。経営の分析なので ADMIN だけ
      '/counter-ux-stats',
      '/tax-reports',
      // 便4 法定台帳: 本人確認の欠けと、万一のときに刷る紙。経営・法務の数字なので ADMIN だけ
      '/legal-ledger',
      '/sales-records',
      '/receivables',
      // PIN の方針（V51）。どの画面を PIN で守るか等の会社設定。自分の PIN を変える
      // /settings/pin とは別物で、こちらは ADMIN 限定かつ常に PIN で守られる
      '/settings/pin-policy',
      '/settings/company',
      '/settings/expense-accounts',
      // ゴミの単価（裁定 138／151〔仮番〕）: 既定の単価を決めるのは管理者
      '/settings/off-slip-charge-types',
      '/settings/notifications',
      '/settings/operators',
      // 会社しらべ端末（V98）: 登録コードの発行・端末の停止は ADMIN だけ
      '/settings/lookup-devices',
      // 店舗アプリ（V212〔仮番〕）: PC の登録・移す・設定・暗証番号は ADMIN だけ
      '/settings/store-agents',
      // 受付端末（V93）。iPad へ配る資格の発行・無効化なので ADMIN 限定
      '/settings/counter-devices',
    ]);
  });

  it('OCR 実況（大王 2026-10-16）: メニューは ADMIN だけ・操作員のメニューには出ない', () => {
    const e = NAV_ENTRIES.find(x => x.to === '/counter-screen');
    expect(e?.roles).toEqual(['ADMIN']);
    expect(visibleEntries('OPERATOR', { field: true }).map(x => x.to)).not.toContain('/counter-screen');
    expect(visibleEntries('ADMIN', { field: true }).map(x => x.to)).toContain('/counter-screen');
  });

  it('署名後の台帳補い（大王 2026-11-14）: 三層とも ADMIN だけ・日常メニューには出さない（入口は法定台帳の見出し）', () => {
    const path = '/legal-ledger/stale-after-sign';
    const e = ROUTE_ENTRIES.find(x => x.to === path);
    expect(e?.roles).toEqual(['ADMIN']);
    expect(e?.hiddenFromNav).toBe(true);
    expect(canAccess(path, 'ADMIN')).toBe(true);
    expect(canAccess(path, 'OPERATOR')).toBe(false);
    expect(canAccess(path, null)).toBe(false);
    expect(NAV_ENTRIES.map(x => x.to)).not.toContain(path);
    // ルート側の門（App.tsx の RequireRole）も ADMIN だけ。メニューと食い違うと URL 直打ちで操作員が入れる
    const route = appSrc.split('\n').filter(l => l.includes('path="legal-ledger/stale-after-sign"'));
    expect(route, 'App.tsx にこのルートが 1 行だけある').toHaveLength(1);
    expect(route[0]).toContain("<RequireRole roles={['ADMIN']}>");
  });

  it('お客様フォロー（裁定 306〔仮番〕）: 三層とも ADMIN と OPERATOR・メニューは顧客管理の真下', () => {
    const path = '/customer-follow';
    expect(NAV_ENTRIES.find(x => x.to === path)?.roles).toEqual(['ADMIN', 'OPERATOR']);
    expect(canAccess(path, 'OPERATOR')).toBe(true);
    expect(canAccess(path, 'ADMIN')).toBe(true);
    expect(canAccess(path, null)).toBe(false);
    const order = NAV_ENTRIES.map(x => x.to);
    expect(order.indexOf(path)).toBe(order.indexOf('/customers') + 1);
    const desk = MENU_GROUP_PATHS.desk;
    expect(desk.indexOf(path)).toBe(desk.indexOf('/customers') + 1);
    // 後端 RetentionController の @RequireRole({"ADMIN","OPERATOR"}) とルート側の門を揃える
    const route = appSrc.split('\n').filter(l => l.includes('path="customer-follow"'));
    expect(route, 'App.tsx にこのルートが 1 行だけある').toHaveLength(1);
    expect(route[0]).toContain("<RequireRole roles={['ADMIN', 'OPERATOR']}>");
  });

  it('店舗アプリ（V212〔仮番〕）: ルート側の門（App.tsx の RequireRole）もメニューと同じ ADMIN だけ', () => {
    // メニュー側だけ見ていると、ルートを ['ADMIN','OPERATOR'] に広げても緑のまま（#1592 A 審査 任意②）
    expect(NAV_ENTRIES.find(x => x.to === '/settings/store-agents')?.roles).toEqual(['ADMIN']);
    const route = appSrc.split('\n').filter(l => l.includes('path="settings/store-agents"'));
    expect(route, 'App.tsx にこのルートが 1 行だけある').toHaveLength(1);
    expect(route[0]).toContain("<RequireRole roles={['ADMIN']}>");
  });

  it('role が null（restore 失敗）のとき roles 付き項目は全部隠れる — fail-closed', () => {
    const tos = visibleEntries(null).map(e => e.to);
    expect(tos).not.toContain('/dashboard');
    expect(tos).not.toContain('/tax-reports');
    expect(tos).not.toContain('/sales-records');
    expect(tos).not.toContain('/purchase-matrix');
    expect(tos).not.toContain('/receivables');
    expect(tos).not.toContain('/public-prices');
    expect(tos).not.toContain('/settings/operators');
    expect(tos).not.toContain('/settings/pin-policy');
  });

  it('官网価格センターは daily の全員向け入口で、旧保守画面は日常メニューに出さない', () => {
    const entry = NAV_ENTRIES.find(e => e.to === '/price-center');
    expect(entry).toEqual({
      to: '/price-center',
      label: '官网価格センター',
      // ⚠️ 三言語化で足した列。`toMatchObject` へ緩めず、承認したことが判る形で書き足す
      labelKey: 'nav.menu.priceCenter',
      iconKey: 'publicPrices',
      area: 'daily',
      shortLabel: '官网価格',
      shortLabelKey: 'nav.menu.priceCenter.short',
    });
    expect(visibleEntries('OPERATOR').map(e => e.to)).toContain('/price-center');
    expect(canAccess('/price-center', 'OPERATOR')).toBe(true);
    expect(NAV_ENTRIES.map(e => e.to)).not.toContain('/public-prices');
  });

  it('撤去済みページはもう存在しない（現場計量・売却側）', () => {
    const tos = [CTA_ENTRY, ...NAV_ENTRIES].map(e => e.to);
    for (const gone of ['/field-board', '/new-shipment', '/shipments', '/inventory', '/accounts-receivable']) {
      expect(tos).not.toContain(gone);
    }
  });
});

describe('visibleGroups — 空グループは出さない', () => {
  it('OPERATOR の「経営・分析」には許可された仕入記録と別収費用だけが出る', () => {
    const titles = visibleGroups('OPERATOR').map(g => g.title);
    expect(titles).toEqual(['業務', '経営・分析', '設定']);
    expect(visibleGroups('OPERATOR').find(g => g.area === 'management')?.items.map(e => e.to))
      .toEqual(['/purchase-matrix', '/off-slip-charges']);
  });

  it('ADMIN には3グループ全部出る', () => {
    expect(visibleGroups('ADMIN').map(g => g.title)).toEqual(['業務', '経営・分析', '設定']);
  });

  /*
   * ⚠️ 上の 2 例は<b>日本語の字面</b>を見ている。`AREA_TITLES` を日本語の正本として
   * 据え置いた（訳は描画側で `AREA_TITLE_KEYS` から作る）ので、この断言は生きたまま。
   * ただし字面は改名で動きうるので、<b>動かない識別子 `area`</b> の側も同時に固定する
   * —— 折り畳み状態の保存キーが `area` である、という既存の設計判断とも一致する。
   */
  it('⭐ 見出しの識別子（改名で動かないほう）も固定する', () => {
    expect(visibleGroups('OPERATOR').map(g => g.area)).toEqual(['daily', 'management', 'settings']);
    expect(visibleGroups('ADMIN').map(g => g.area)).toEqual(['daily', 'management', 'settings']);
  });

  it('⭐ 見出しの翻訳キーは日本語の正本と一字一句同じものを指す', () => {
    for (const g of visibleGroups('ADMIN')) {
      expect(g.titleKey).toBe(AREA_TITLE_KEYS[g.area]);
      expect(jaJP[g.titleKey]).toBe(AREA_TITLES[g.area]);
    }
  });
});

/**
 * 三言語化の受け皿。
 *
 * <p>この定数は React の外に在って {@code t()} を呼べないので、<b>日本語の label を正本に残し
 * labelKey を足す</b>形にした（`pinPolicyChoices()` など言語を持たない読み手が居るため）。
 * その代わり<b>2 つが食い違わないこと</b>を機械で押さえる —— 片方だけ直すと、
 * 日本語画面と中英画面で別の呼び名が出る。</p>
 */
describe('翻訳キー — 日本語の正本と 1 対 1', () => {
  const ALL = [CTA_ENTRY, ...ROUTE_ENTRIES];

  it('⭐ 全項目が labelKey を持ち、辞書に実在する', () => {
    for (const e of ALL) {
      expect(e.labelKey, e.to).toBeTruthy();
      expect(Object.prototype.hasOwnProperty.call(jaJP, e.labelKey), `${e.to} → ${e.labelKey}`).toBe(true);
    }
  });

  it('⭐ jaJP[labelKey] は label と一字一句同じ', () => {
    for (const e of ALL) expect(jaJP[e.labelKey], e.to).toBe(e.label);
  });

  it('⭐ 短名も同じ規律（短名を持つ項目は shortLabelKey も持つ・逆も同じ）', () => {
    for (const e of ALL) {
      expect(!!e.shortLabelKey, `${e.to} の短名とキーは対で在ること`).toBe(!!e.shortLabel);
      if (e.shortLabelKey) expect(jaJP[e.shortLabelKey], e.to).toBe(e.shortLabel);
    }
    // 反証: 短名を持つ項目が実際に在る（空の for を通り抜けていない）
    expect(ALL.filter(e => e.shortLabelKey).length).toBeGreaterThan(10);
  });

  it("⭐ shortLabelKey は必ず '.short' で終わる（labelKey と取り違えると幅予算検査が長名を測る）", () => {
    for (const e of ALL) {
      if (e.shortLabelKey) expect(e.shortLabelKey, e.to).toMatch(/\.short$/);
    }
    // 反証: 空の for を通り抜けていない
    expect(ALL.some(e => e.shortLabelKey)).toBe(true);
  });
});

/*
 * ⚠️ ここに在った `mobileMainTabs` / `mobileMoreItems` の4例は **意図的に移した**（2026-08-17）。
 *
 * 理由: 底部タブの並びが**コードに固定されていて利用者が変えられなかった**。
 * 大王「有的每天几十上百次的使用…让我自定义的更方便点击」に対し、
 * いちばん押される4つが唯一変更不能だったので、並びを利用者データ（`navPrefs`）へ出した。
 * それに伴い**既定も変わった** — 大王 2026-08-17「手機＝顧客に写真を足す・注文照会・売上と財務」より
 * 顧客・履歴・売上・伝票（開単は PC でやるので4番目）。
 *
 * 同等以上の検査は `navPrefs.test.ts` に在る:
 *   「既定は4件」「利用者が並べ替えたらそのとおり」「タブ ∪ その他 = 可視項目が過不足なく1回ずつ」
 *   「手機と PC は別の並びを持てる」。
 * ここで消した「4つ以下」「漏れも重複も無い」は向こうで **role=null も含めて**検査している。
 */

describe('landingPath — ログイン着地点', () => {
  it('OPERATOR は伝票入力へ直行（開単が仕事）', () => {
    expect(landingPath('OPERATOR')).toBe('/new-slip');
  });
  it('ADMIN も伝票入力へ（Q-20261008-02。ダッシュボードはメニューから入れる）', () => {
    expect(landingPath('ADMIN')).toBe('/new-slip');
  });
  it('role 不明でも安全な着地点（ADMIN 専用ページに落とさない）', () => {
    expect(landingPath(null)).toBe('/new-slip');
  });

  // 首页改版 P2（大王 11-06 問答卡②「手机先到首页，电脑不变」）
  it('手機の ADMIN だけホームへ（375 幅・767 幅）', () => {
    expect(landingPath('ADMIN', 375)).toBe('/dashboard');
    expect(landingPath('ADMIN', 767)).toBe('/dashboard');
  });
  it('PC・事務所 iPad の ADMIN は今までどおり開単（768 幅以上）', () => {
    expect(MOBILE_LANDING_MAX_WIDTH).toBe(768);
    expect(landingPath('ADMIN', 768)).toBe('/new-slip');
    expect(landingPath('ADMIN', 1024)).toBe('/new-slip');
    expect(landingPath('ADMIN', 1920)).toBe('/new-slip');
  });
  it('手機でも OPERATOR・role 不明は開単（ADMIN 専用ページに落とさない）', () => {
    expect(landingPath('OPERATOR', 375)).toBe('/new-slip');
    expect(landingPath(null, 375)).toBe('/new-slip');
  });
  it('currentLandingPath は window の幅で引く（window が無ければ開単）', () => {
    try {
      vi.stubGlobal('window', { innerWidth: 390 });
      expect(currentLandingPath('ADMIN')).toBe('/dashboard');
      vi.stubGlobal('window', { innerWidth: 1280 });
      expect(currentLandingPath('ADMIN')).toBe('/new-slip');
      vi.stubGlobal('window', undefined);
      expect(currentLandingPath('ADMIN')).toBe('/new-slip');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('canAccess — ルートガードの判定', () => {
  it('OPERATOR は ADMIN 専用パスに入れない', () => {
    expect(canAccess('/dashboard', 'OPERATOR')).toBe(false);
    expect(canAccess('/dashboard/anything', 'OPERATOR')).toBe(false);
    expect(canAccess('/tax-reports', 'OPERATOR')).toBe(false);
    expect(canAccess('/sales-records', 'OPERATOR')).toBe(false);
    expect(canAccess('/receivables', 'OPERATOR')).toBe(false);
    expect(canAccess('/settings/operators', 'OPERATOR')).toBe(false);
  });
  it('OPERATOR は業務パスに入れる', () => {
    expect(canAccess('/history', 'OPERATOR')).toBe(true);
    // /cash は 2026-09-02 に V71（三勘定・ADMIN専用の /cash/overview 子ルートを持っていた）
    // から現金日結（OPERATOR も使う独立ページ）へ差し替え。子ルート自体が無くなったので
    // 「共有親より厳しい子」の実例は今のところ無い（機構自体は canAccess の longest-match で健在）
    expect(canAccess('/cash', 'OPERATOR')).toBe(true);
  });
  it('exact match: ADMIN 専用パスは ADMIN だけ通す', () => {
    expect(canAccess('/dashboard', 'ADMIN')).toBe(true);
    expect(canAccess('/dashboard', null)).toBe(false);
  });
  it('ナビ外のパス（/new-slip 等）はここでは制限しない', () => {
    expect(canAccess('/new-slip', 'OPERATOR')).toBe(true);
  });
  it('サブパスも親の制限を受ける', () => {
    expect(canAccess('/tax-reports/2026/6', 'OPERATOR')).toBe(false);
  });
});
