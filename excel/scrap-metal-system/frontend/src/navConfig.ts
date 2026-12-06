/**
 * ナビゲーションの唯一のデータソース（F6）
 *
 * ここに書いた項目とロール制限が、PC縦サイドバー / PC横バー / 設定ドロップダウン /
 * モバイル底部ナビ の全部に反映される。以前はメニュー定数が Layout.tsx と
 * MobileBottomNav.tsx に二重管理され、レンダリング分岐が5系統あったため、
 * 「片方だけ隠れて片方に漏れる」缺口が実際に2件発生していた
 * （横バーの設定ドロップダウンに ADMIN 限定の経費科目が漏れる / モバイルに通知設定が無い）。
 * 新しい項目・新しいロール制限は必ずこのファイルだけを編集すること。
 *
 * ロールの考え方（F6 の前台/後台分離）:
 *   - roles 未指定  = 全ロール（ADMIN / OPERATOR）に表示
 *   - roles:['ADMIN'] = 経営数字・設定・マスタ管理。事務所オペレータには
 *     メニューにも出さず、URL 直打ちもルートガードで拦截し、バックエンドも 403。
 *   「メニューで隠すだけ」は分離ではない — 三層（メニュー/ルート/API）を揃える。
 */

import type { TranslationKey } from './i18n/types';

export type NavArea = 'daily' | 'management' | 'settings';

/** 後端の機能開関の実測値。`field` = `app.field.enabled`（外場） */
export interface NavFeatures {
  field?: boolean;
}

export interface NavEntry {
  to: string;
  /**
   * 呼び名の<b>正本は日本語のここ</b>。三言語化しても消さない。
   *
   * <p>この定数は React の外に在るので {@code useI18n()} を呼べない。訳は
   * {@link NavEntry.labelKey} を描画側で {@code t()} に通して作る
   * （{@code NavOrderEditor} / {@code NavOverflowMenu} が実例）。</p>
   *
   * <p>⚠️ <b>label を訳語で埋めてはいけない。</b> `pinPolicyChoices()` など
   * ナビを唯一ソースとして読む純関数が幾つも在り、そちらは言語を持たない。
   * 日本語の字面を固定している守衛テストも、この列が正本である前提で立っている。</p>
   */
  label: string;
  /**
   * 画面に出すときの翻訳キー。{@code jaJP[labelKey]} は {@link NavEntry.label} と
   * <b>一字一句同じ</b>でなければならない（`navConfig.test.ts` が突き合わせる）。
   */
  labelKey: TranslationKey;
  iconKey: string;
  area: NavArea;
  /** 表示・アクセスを許可するロール（未指定 = 全ロール） */
  roles?: string[];
  /**
   * 後端の機能開関が<b>開いているときだけ</b>ナビへ出す項目の印。
   * 呼び出し側が開関の実測値（{@link NavFeatures}）を渡さなければ隠れる（fail-closed）。
   * 隠すのはナビだけで、ルートのロール判定（{@link canAccess}）は変えない。
   */
  requiresFeature?: keyof NavFeatures;
  /** 直達・PIN・見出し用のルート情報は残し、日常ナビだけから隠す */
  hiddenFromNav?: boolean;
  /**
   * 手機の底部タブ用の短い名前（未指定なら {@link NavEntry.label} を使う）。
   *
   * ⚠️ 375px を 5 分割すると 1 マス 75px しかない。12px の文字なら 6 文字が限界で、
   * 「ダッシュボード」(7文字 ≒ 84px) は**入らない**。底部タブに出る可能性がある項目には短名が要る。
   */
  shortLabel?: string;
  /**
   * {@link NavEntry.shortLabel} の翻訳キー（短名を持つ項目だけ）。
   *
   * <p>⚠️ <b>短名の予算は言語ごとに違う。</b> 1 マス 75px を全角なら 4 文字、
   * 半角なら 8 文字で使い切る。`navPrefs.test.ts` が三言語すべてを回して幅で検査する。</p>
   */
  shortLabelKey?: TranslationKey;
  /**
   * 押すと<b>新しいタブ</b>で開く（いまの画面を残す）。ログインの外に在る客向けの頁（{@link PUBLIC_TREND_PATH}）だけ。
   * 描き手は NavLink に {@link navLinkTargetProps} を必ず渡す（`navConfig.trendLink.test.ts` が 4 部品を走査する）。
   */
  opensNewTab?: true;
}

/** 客に見せる「相場のうごき」頁（ログイン不要・#1758）。App.tsx の Route も同じ '/trend' */
export const PUBLIC_TREND_PATH = '/trend';

/** メニューの NavLink に渡す属性。{@link NavEntry.opensNewTab} の項目だけ新しいタブ、他は何も足さない */
export function navLinkTargetProps(entry: Pick<NavEntry, 'opensNewTab'>): { target?: '_blank'; rel?: string } {
  return entry.opensNewTab ? { target: '_blank', rel: 'noopener noreferrer' } : {};
}

/** 開単 CTA — グループ外の最上位ボタン（全ロール） */
export const CTA_ENTRY: NavEntry = { to: '/new-slip', label: '伝票入力', labelKey: 'nav.menu.newSlip', iconKey: 'slip', area: 'daily', shortLabel: '伝票', shortLabelKey: 'nav.menu.newSlip.short' };

/** 全ルート項目（CTA を除く）。hiddenFromNav も含むメタデータの唯一ソース */
export const ROUTE_ENTRIES: NavEntry[] = [
  // ── 業務（毎日の仕事） ──
  { to: '/history', label: '取引履歴', labelKey: 'nav.menu.history', iconKey: 'history', area: 'daily', shortLabel: '履歴', shortLabelKey: 'nav.menu.history.short' },
  // 大秤の過去の読数を探す（裁定 229〔仮番〕）。全員が見られる。保存と削除は画面の中で管理者だけ
  { to: '/scale-history', label: '大秤履歴', labelKey: 'nav.menu.scaleHistory', iconKey: 'history', area: 'daily', shortLabel: '大秤', shortLabelKey: 'nav.menu.scaleHistory.short' },
  { to: '/customers', label: '顧客管理', labelKey: 'nav.menu.customers', iconKey: 'customers', area: 'daily', shortLabel: '顧客', shortLabelKey: 'nav.menu.customers.short' },
  // 価格に敏感なお客様の引き留め（裁定 306〔仮番〕）。Slack の知らせはここを指す。後端 RetentionController と同じ両ロール
  { to: '/customer-follow', label: 'お客様フォロー', labelKey: 'nav.menu.customerFollow', iconKey: 'customers', area: 'daily', roles: ['ADMIN', 'OPERATOR'], shortLabel: 'フォロー', shortLabelKey: 'nav.menu.customerFollow.short' },
  { to: '/products', label: '商品管理', labelKey: 'nav.menu.products', iconKey: 'products', area: 'daily', shortLabel: '商品', shortLabelKey: 'nav.menu.products.short' },
  { to: '/price-center', label: '官网価格センター', labelKey: 'nav.menu.priceCenter', iconKey: 'publicPrices', area: 'daily', shortLabel: '官网価格', shortLabelKey: 'nav.menu.priceCenter.short' },
  { to: '/cash', label: '現金日結', labelKey: 'nav.menu.cash', iconKey: 'cash', area: 'daily', shortLabel: '現金', shortLabelKey: 'nav.menu.cash.short' },
  // 出納帳の月次査帳ページ。/cash と同じ権限線（帳簿を読む仕事は両ロールにある）
  { to: '/ledger', label: '出納帳', labelKey: 'nav.menu.ledger', iconKey: 'ledger', area: 'daily', shortLabel: '出納帳', shortLabelKey: 'nav.menu.ledger.short' },
  // 後日払いの未払い一覧（大王 2026-09-27）。支払うのは全操作員（出納帳へ記入と同じ・権限の門なし）
  { to: '/pay-later', label: '未払い一覧', labelKey: 'nav.menu.payLater', iconKey: 'payables', area: 'daily', shortLabel: '未払', shortLabelKey: 'nav.menu.payLater.short' },
  { to: '/petty-cash', label: '小口現金', labelKey: 'nav.menu.pettyCash', iconKey: 'pettyCash', area: 'daily', shortLabel: '小口', shortLabelKey: 'nav.menu.pettyCash.short' },
  { to: '/payables', label: '買掛金', labelKey: 'nav.menu.payables', iconKey: 'payables', area: 'daily', shortLabel: '買掛', shortLabelKey: 'nav.menu.payables.short' },
  { to: '/sync-health', label: '同期健全性', labelKey: 'nav.menu.syncHealth', iconKey: 'syncHealth', area: 'daily', shortLabel: '同期', shortLabelKey: 'nav.menu.syncHealth.short' },
  { to: '/field-work', label: 'FIELD 読取専用', labelKey: 'nav.menu.fieldWork', iconKey: 'history', area: 'daily', roles: ['ADMIN', 'OPERATOR'], requiresFeature: 'field', shortLabel: '現場', shortLabelKey: 'nav.menu.fieldWork.short' },
  // OCR 端末の画面の実況（大王 2026-10-16「家からでもどの PC からでも観たい」）。メニューは ADMIN だけ。
  // ⚠️ ルートと後端は ADMIN/OPERATOR のまま（受付 PC の「画面を見る」ボタンから操作員も開く）。Layout の外の全画面頁
  { to: '/counter-screen', label: 'OCR 実況', labelKey: 'nav.menu.counterScreen', iconKey: 'dashboard', area: 'daily', roles: ['ADMIN'], shortLabel: '実況', shortLabelKey: 'nav.menu.counterScreen.short' },
  // 客に見せる相場の頁（大王 2026-11-20 問答卡「左侧菜单加一项」）。全員・新しいタブで開く（開単は残る）
  { to: PUBLIC_TREND_PATH, label: '相場のうごき', labelKey: 'nav.menu.publicTrend', iconKey: 'reports', area: 'daily', opensNewTab: true, shortLabel: '相場', shortLabelKey: 'nav.menu.publicTrend.short' },

  // ── 経営・分析（ADMIN 限定 — 経営数字は事務所オペレータに出さない） ──
  { to: '/dashboard', label: 'ダッシュボード', labelKey: 'nav.menu.dashboard', iconKey: 'dashboard', area: 'management', roles: ['ADMIN'], shortLabel: '売上', shortLabelKey: 'nav.menu.dashboard.short' },
  { to: '/reports', label: '統計レポート', labelKey: 'nav.menu.reports', iconKey: 'reports', area: 'management', roles: ['ADMIN'], shortLabel: '分析', shortLabelKey: 'nav.menu.reports.short' },
  // OCR 利用統計（大王 2026-10-18「就好像 google 广告分析一下」）。客の操作の記録から頁の滞在・離脱・釦を数える。ADMIN だけ（三層とも）
  { to: '/counter-ux-stats', label: 'OCR 利用統計', labelKey: 'nav.menu.counterUxStats', iconKey: 'reports', area: 'management', roles: ['ADMIN'], shortLabel: 'OCR統計', shortLabelKey: 'nav.menu.counterUxStats.short' },
  { to: '/tax-reports', label: '税理士提出資料', labelKey: 'nav.menu.taxReports', iconKey: 'taxReport', area: 'management', roles: ['ADMIN'], shortLabel: '税理士', shortLabelKey: 'nav.menu.taxReports.short' },
  { to: '/legal-ledger', label: '法定台帳', labelKey: 'nav.menu.legalLedger', iconKey: 'taxReport', area: 'management', roles: ['ADMIN'], shortLabel: '台帳', shortLabelKey: 'nav.menu.legalLedger.short' },
  // 署名後の台帳補い（大王 2026-11-14「做小画面，管理员自己点」）。入口は法定台帳の見出しの右だけ。ADMIN（三層とも・後端は LegalLedgerController のクラス注解）
  { to: '/legal-ledger/stale-after-sign', label: '署名後の台帳補い', labelKey: 'nav.menu.legalLedgerStale', iconKey: 'taxReport', area: 'management', roles: ['ADMIN'], hiddenFromNav: true },
  { to: '/sales-records', label: '売鉄記録', labelKey: 'nav.menu.salesRecords', iconKey: 'salesRecords', area: 'management', roles: ['ADMIN'], shortLabel: '売鉄', shortLabelKey: 'nav.menu.salesRecords.short' },
  { to: '/purchase-matrix', label: '仕入記録', labelKey: 'nav.menu.purchaseMatrix', iconKey: 'reports', area: 'management', roles: ['ADMIN', 'OPERATOR'], shortLabel: '仕入', shortLabelKey: 'nav.menu.purchaseMatrix.short' },
  // 別収費用（ゴミ代など・裁定 138〔仮番〕）: 本日は全員・他の日と CSV は ADMIN（後端で落実）
  { to: '/off-slip-charges', label: '別収費用', labelKey: 'nav.menu.offSlipStats', iconKey: 'reports', area: 'management', roles: ['ADMIN', 'OPERATOR'], shortLabel: '別収', shortLabelKey: 'nav.menu.offSlipStats.short' },
  { to: '/receivables', label: '売掛金', labelKey: 'nav.menu.receivables', iconKey: 'receivables', area: 'management', roles: ['ADMIN'], shortLabel: '売掛', shortLabelKey: 'nav.menu.receivables.short' },
  // 旧官网公開価格は ADMIN 保守用。直達・PIN・見出し情報を保ったまま日常ナビだけ隠す。
  { to: '/public-prices', label: '官网公開価格', labelKey: 'nav.menu.publicPrices', iconKey: 'publicPrices', area: 'management', roles: ['ADMIN'], hiddenFromNav: true },
  // ── 設定 ──
  { to: '/settings/appearance', label: '外観設定', labelKey: 'nav.menu.appearance', iconKey: 'appearance', area: 'settings', shortLabel: '外観', shortLabelKey: 'nav.menu.appearance.short' },
  { to: '/settings/remarks', label: '備考設定', labelKey: 'nav.menu.remarks', iconKey: 'remarks', area: 'settings' },
  // PIN は各自が自分のものを管理する（大王裁定 2026-08-22・上限72h）ので全ロールに開く。
  // ADMIN 専用ではない点に注意 — ここを roles:['ADMIN'] にすると従業員が自分の PIN を変えられない。
  { to: '/settings/pin', label: 'PIN設定', labelKey: 'nav.menu.pin', iconKey: 'pin', area: 'settings', shortLabel: 'PIN', shortLabelKey: 'nav.menu.pin.short' },
  // ⚠️ 上の /settings/pin は「自分の PIN を変える」（全ロール・PIN で守らない）。
  // こちらは「会社としてどの画面を PIN で守るか」（ADMIN・常に PIN で守る）。別物。
  { to: '/settings/pin-policy', label: 'PINの方針', labelKey: 'nav.menu.pinPolicy', iconKey: 'pin', area: 'settings', roles: ['ADMIN'], shortLabel: 'PIN方針', shortLabelKey: 'nav.menu.pinPolicy.short' },
  { to: '/settings/company', label: '会社設定', labelKey: 'nav.menu.company', iconKey: 'company', area: 'settings', roles: ['ADMIN'] },
  { to: '/settings/expense-accounts', label: '経費科目', labelKey: 'nav.menu.expenseAccounts', iconKey: 'expenseAccounts', area: 'settings', roles: ['ADMIN'], shortLabel: '経費', shortLabelKey: 'nav.menu.expenseAccounts.short' },
  { to: '/settings/off-slip-charge-types', label: 'ゴミの単価', labelKey: 'nav.menu.offSlipTypes', iconKey: 'expenseAccounts', area: 'settings', roles: ['ADMIN'], shortLabel: 'ゴミ単価', shortLabelKey: 'nav.menu.offSlipTypes.short' },
  { to: '/settings/notifications', label: '通知設定', labelKey: 'nav.menu.notifications', iconKey: 'notifications', area: 'settings', roles: ['ADMIN'], shortLabel: '通知', shortLabelKey: 'nav.menu.notifications.short' },
  { to: '/settings/operators', label: '操作員管理', labelKey: 'nav.menu.operators', iconKey: 'operators', area: 'settings', roles: ['ADMIN'], shortLabel: '操作員', shortLabelKey: 'nav.menu.operators.short' },
  // 会社しらべ（独立フロント）の端末管理（V98）。登録コードの発行と停止は ADMIN だけ
  { to: '/settings/lookup-devices', label: '会社しらべ端末', labelKey: 'nav.menu.lookupDevices', iconKey: 'operators', area: 'settings', roles: ['ADMIN'], shortLabel: '端末', shortLabelKey: 'nav.menu.lookupDevices.short' },
  // 店舗アプリ（V212〔仮番〕・大王 2026-11-11）: PC の登録・移す・設定・暗証番号は ADMIN だけ
  { to: '/settings/store-agents', label: '店舗アプリ', labelKey: 'nav.menu.storeAgents', iconKey: 'operators', area: 'settings', roles: ['ADMIN'], shortLabel: '店舗', shortLabelKey: 'nav.menu.storeAgents.short' },
  // 今日の受付（V123・BOARD #66）: 営業開始で登録した端末がつながる（V166・6 桁は後備）。登録済み端末の一覧もここ。朝は現場が押すので OPERATOR も（API も同じ 2 役。登録・作廃は後端で ADMIN だけ）
  { to: '/settings/counter-today', label: '今日の受付', labelKey: 'nav.menu.counterToday', iconKey: 'operators', area: 'settings', roles: ['ADMIN', 'OPERATOR'], shortLabel: '受付', shortLabelKey: 'nav.menu.counterToday.short' },
  // 特典（大王 2026-10-25）: 5 万以上の客に OCR が出す盆。品切れの開閉は全操作員、追加・並べ替え・動画は後端で ADMIN だけ
  { to: '/settings/counter-perks', label: '特典', labelKey: 'nav.menu.counterPerks', iconKey: 'company', area: 'settings', roles: ['ADMIN', 'OPERATOR'], shortLabel: '特典', shortLabelKey: 'nav.menu.counterPerks.short' },
  // 受付端末（iPad）の登録簿。V93。資格を配る行為なので ADMIN 限定（裁定 G-1 / 63-4）
  { to: '/settings/counter-devices', label: '受付端末', labelKey: 'nav.menu.counterDevices', iconKey: 'operators', area: 'settings', roles: ['ADMIN'], shortLabel: '端末', shortLabelKey: 'nav.menu.counterDevices.short' },
];

/** PC・モバイル・並べ替え設定に出す日常ナビ項目 */
export const NAV_ENTRIES: NavEntry[] = ROUTE_ENTRIES.filter(entry => !entry.hiddenFromNav);

/**
 * 見出しの<b>正本は日本語のここ</b>（{@link NavEntry.label} と同じ考え方）。
 * この定数も React の外なので、訳は {@link AREA_TITLE_KEYS} を描画側で {@code t()} に通す。
 */
export const AREA_TITLES: Record<NavArea, string> = {
  daily: '業務',
  management: '経営・分析',
  settings: '設定',
};

/**
 * 見出しの翻訳キー。<b>畳んだ状態の保存キーには使わない</b> — 保存キーは今まで通り
 * {@link NavArea}（`area`）。表示名でも翻訳キーでもなく `area` が識別子である、
 * という既存の設計判断はそのまま。
 */
export const AREA_TITLE_KEYS: Record<NavArea, TranslationKey> = {
  daily: 'nav.area.daily',
  management: 'nav.area.management',
  settings: 'nav.area.settings',
};

/* ═══════════════════════════════════════════
   PC 縦サイドバーの組（大王 2026-10-26・D 草稿 v2 VcZfGxNVBZVU7K6Ebg9ArR）
   ═══════════════════════════════════════════
 * 縦サイドバーだけが使う並び。横バー・手機・並べ替え設定は今まで通り {@link NavArea} を読む。
 * 「★ よく使う」に入っている項目は組から抜けて上へ出る（{@link DEFAULT_FAVORITES}）。
 * ⚠️ NAV_ENTRIES の全項目は {@link MENU_GROUP_PATHS} か {@link SETTINGS_SECTIONS} の
 * <b>どちらか 1 か所だけ</b>に居なければならない（`navMenu.test.ts` が突き合わせる）。
 * 新しい項目を足したら、ここにも 1 行足す —— 足し忘れると縦メニューから消える。
 */
export type MenuGroup = 'money' | 'records' | 'desk';

export const MENU_GROUP_ORDER: readonly MenuGroup[] = ['money', 'records', 'desk'];

export const MENU_GROUP_TITLE_KEYS: Record<MenuGroup, TranslationKey> = {
  money: 'nav.group.money',
  records: 'nav.group.records',
  desk: 'nav.group.desk',
};

export const MENU_GROUP_ICON_KEYS: Record<MenuGroup, string> = {
  money: 'groupMoney',
  records: 'reports',
  desk: 'groupDesk',
};

/** 組ごとの並び（草稿の順）。★ を外した項目はここの位置へ戻る */
export const MENU_GROUP_PATHS: Record<MenuGroup, readonly string[]> = {
  money: ['/ledger', '/cash', '/pay-later', '/petty-cash', '/off-slip-charges', '/payables', '/receivables'],
  records: ['/history', '/scale-history', '/dashboard', '/reports', '/purchase-matrix', '/sales-records', '/tax-reports', '/legal-ledger', '/counter-ux-stats'],
  desk: ['/customers', '/customer-follow', '/products', '/settings/counter-today', '/settings/counter-perks', '/counter-screen', '/field-work', '/price-center', PUBLIC_TREND_PATH],
};

/** ★ よく使う の既定（大王 2026-10-26「默认我定，每人可点星调整」）。並びもこの順 */
export const DEFAULT_FAVORITES: readonly string[] = ['/history', '/ledger', '/cash', '/customers', '/products'];

/** ★ の上限。超えると toast で断る（草稿 v2） */
export const FAVORITES_MAX = 8;

/** 設定のまとめ頁。ナビ項目ではない（ロールの門なし・中の札をロールで絞る） */
export const SETTINGS_HUB_PATH = '/settings';

export type SettingsSection = 'personal' | 'company' | 'people' | 'system';

/** 設定のまとめ頁の区分と札（草稿 v2）。札はロールで絞る（{@link visibleEntries} と同じ門） */
export const SETTINGS_SECTIONS: readonly {
  section: SettingsSection;
  titleKey: TranslationKey;
  items: readonly { to: string; descKey: TranslationKey }[];
}[] = [
  {
    section: 'personal',
    titleKey: 'settingsHub.section.personal',
    items: [
      { to: '/settings/appearance', descKey: 'settingsHub.desc.appearance' },
      { to: '/settings/pin', descKey: 'settingsHub.desc.pin' },
      { to: '/settings/remarks', descKey: 'settingsHub.desc.remarks' },
    ],
  },
  {
    section: 'company',
    titleKey: 'settingsHub.section.company',
    items: [
      { to: '/settings/company', descKey: 'settingsHub.desc.company' },
      { to: '/settings/expense-accounts', descKey: 'settingsHub.desc.expenseAccounts' },
      { to: '/settings/off-slip-charge-types', descKey: 'settingsHub.desc.offSlipTypes' },
      { to: '/settings/notifications', descKey: 'settingsHub.desc.notifications' },
    ],
  },
  {
    section: 'people',
    titleKey: 'settingsHub.section.people',
    items: [
      { to: '/settings/operators', descKey: 'settingsHub.desc.operators' },
      { to: '/settings/pin-policy', descKey: 'settingsHub.desc.pinPolicy' },
      { to: '/settings/counter-devices', descKey: 'settingsHub.desc.counterDevices' },
      { to: '/settings/lookup-devices', descKey: 'settingsHub.desc.lookupDevices' },
      { to: '/settings/store-agents', descKey: 'settingsHub.desc.storeAgents' },
    ],
  },
  {
    section: 'system',
    titleKey: 'settingsHub.section.system',
    items: [
      { to: '/sync-health', descKey: 'settingsHub.desc.syncHealth' },
    ],
  },
];

/**
 * ロールで項目を絞る。role が null（restore 失敗など）のときは
 * roles 付き項目を全部隠す — fail-closed。
 */
export function visibleEntries(role: string | null, features?: NavFeatures): NavEntry[] {
  return NAV_ENTRIES.filter(e =>
    (!e.roles || (!!role && e.roles.includes(role)))
    && (!e.requiresFeature || features?.[e.requiresFeature] === true));
}

/**
 * エリアごとにグルーピング（空グループは落とす）。
 *
 * <p>⚠️ `area` も返す。折り畳み状態の保存キーに**表示名を使ってはいけない**
 * （「経営・分析」を改名した瞬間に、利用者が畳んでいた状態が迷子になる）。</p>
 */
export function visibleGroups(
  role: string | null,
  features?: NavFeatures,
): { area: NavArea; title: string; titleKey: TranslationKey; items: NavEntry[] }[] {
  const entries = visibleEntries(role, features);
  return (['daily', 'management', 'settings'] as NavArea[])
    .map(area => ({
      area,
      title: AREA_TITLES[area],
      titleKey: AREA_TITLE_KEYS[area],
      items: entries.filter(e => e.area === area),
    }))
    .filter(g => g.items.length > 0);
}

/*
 * 手機の底部タブは `navPrefs.ts` の `mobileTabEntries()` へ移した（2026-08-17）。
 * ここに在った `MOBILE_TAB_CANDIDATES` / `mobileMainTabs` / `mobileMoreItems` は
 * **並びがコードに固定されていて利用者が変えられなかった**。
 * 大王「有的每天几十上百次的使用，这些都要考虑让我自定义的更方便点击」に対し、
 * いちばん押される4つが唯一変更不能だったので、並びを利用者側のデータへ出した。
 */

/** 手機の版面に切り替わる幅（`Layout` の `useIsMobile()` の既定 768 と同じ）。これ未満を「手機」とみなす */
export const MOBILE_LANDING_MAX_WIDTH = 768;

/**
 * ログイン直後・「/」を開いたときの着地点。
 * 開単が仕事なので、既定はロールを問わず伝票入力へ直行（Q-20261008-02: ADMIN も）。
 * <b>例外は手機の ADMIN だけ＝ホーム（/dashboard）</b>（首页改版 P2・大王 11-06 問答卡②「手机先到首页，电脑不变」
 * D 稿 DWEqpf2Bcgwf6Q75UatJiv）。柜台の PC・事務所 iPad（1024 幅）は幅が足りるので今までどおり開単へ。
 *
 * @param viewportWidth 画面の幅（CSS px）。渡さなければ「手機ではない」扱い＝今までと同じ着地点
 */
export function landingPath(role: string | null, viewportWidth?: number): string {
  if (role === 'ADMIN' && viewportWidth != null && viewportWidth < MOBILE_LANDING_MAX_WIDTH) return '/dashboard';
  return '/new-slip';
}

/** いまの画面の幅で `landingPath` を引く（呼び出し側はこちらを使う） */
export function currentLandingPath(role: string | null): string {
  return landingPath(role, typeof window !== 'undefined' ? window.innerWidth : undefined);
}

/** ルートガード用: このパスにこのロールで入ってよいか */
export function canAccess(pathname: string, role: string | null): boolean {
  const entry = ROUTE_ENTRIES
    .filter(e => pathname === e.to || pathname.startsWith(e.to + '/'))
    .reduce<NavEntry | undefined>((best, candidate) => (
      !best || candidate.to.length > best.to.length ? candidate : best
    ), undefined);
  if (!entry) return true; // ナビ外のパス（/new-slip 等）はここでは制限しない
  return !entry.roles || (!!role && entry.roles.includes(role));
}
