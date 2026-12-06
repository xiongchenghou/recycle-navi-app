/**
 * ナビの「よく使う順」— 利用者ごとの並び。
 *
 * <p><b>1 本の並びが 2 箇所を動かす。</b> 手機の底部タブは先頭から入るだけ、
 * PC の横バーは幅に入るだけ。設定する場所を 2 つにすると必ず食い違う。</p>
 *
 * <p>⚠️ <b>{@link NavEntry} には `order` を生やさない。</b> 項目は全社共通、優先度は利用者ごとで
 * 寿命が違う。同じ構造体に入れると、会社既定をサーバから配る段（Phase B）で作り直しになる。
 * Phase B では {@link resolveNavPrefs} に渡す生値の<b>出どころが localStorage からサーバへ変わるだけ</b>。</p>
 *
 * <p>⚠️ <b>並びから外しても項目は消えない。</b> 外れたものは必ず「その他」に入る。
 * `canAccess()` を呼ぶ本番コードは 0 件なので、ナビから消すと URL 直打ちしか手が無くなる。</p>
 */

import { CTA_ENTRY, NAV_ENTRIES, visibleEntries, type NavEntry, type NavFeatures } from './navConfig';
import { mergeColumnOrder } from './utils/columnOrder';

/** 並びの一意キーは `to`（navConfig に id 列が無いため） */
export type NavKey = string;

export interface NavPrefs {
  /** PC の横バー・縦サイドバー用の並び。前にあるものほど手前に出る */
  order: NavKey[];
  /**
   * 手機の底部タブ専用の並び。**未設定なら {@link NavPrefs.order} を使う**。
   *
   * <p>⚠️ <b>2 本に分けているのは、同じ人が端末ごとに違う仕事をしているから</b>
   * （大王 2026-08-17: 「PC 60%＝開単・印刷／手機 40%＝顧客に特徴写真を足す・注文と売上と財務を見る」）。
   * 1 本の並びで両方を駆動すると、PC で開単用に並べた瞬間に手機側が壊れる。</p>
   */
  mobileOrder?: NavKey[];
}

/**
 * 既定の並び。
 *
 * <p>⚠️ <b>先頭 5 件は今日の `MOBILE_TAB_CANDIDATES` と同じ順序でなければならない。</b>
 * `navConfig.test.ts` が `mobileMainTabs('ADMIN'|'OPERATOR')` を 4 要素で完全一致固定しており、
 * 既定を変えるとその 2 例が赤くなる。ここは「今日の挙動」を保つための固定点。</p>
 */
export const DEFAULT_NAV_ORDER: readonly NavKey[] = [
  CTA_ENTRY.to,      // /new-slip
  '/history',
  '/dashboard',
  '/customers',
  '/cash',
  // 残りは navConfig の並び順そのまま
  ...NAV_ENTRIES.map(e => e.to).filter(
    to => !['/history', '/dashboard', '/customers', '/cash'].includes(to),
  ),
];

/**
 * 手機の底部タブの既定順。
 *
 * <p>大王 2026-08-17:「PC 60%＝開単・印刷／手機 40%＝**顧客に特徴写真を足す**・
 * **注文照会**・**売上と財務を見る**」。手機で開単はしないので、PC と同じ並びにはしない。</p>
 *
 * <p>先頭 4 つ = 顧客管理（写真）・取引履歴（注文照会）・ダッシュボード（売上）・伝票入力。
 * 開単の入口は残すが 4 番目。OPERATOR には `/dashboard` が見えないので、
 * 自動的に次の可視項目（現金管理）が繰り上がる。</p>
 */
export const DEFAULT_MOBILE_ORDER: readonly NavKey[] = [
  '/customers',
  '/history',
  '/dashboard',
  CTA_ENTRY.to,      // /new-slip
  ...DEFAULT_NAV_ORDER.filter(
    to => !['/customers', '/history', '/dashboard', CTA_ENTRY.to].includes(to),
  ),
];

export const DEFAULT_NAV_PREFS: NavPrefs = {
  order: [...DEFAULT_NAV_ORDER],
  mobileOrder: [...DEFAULT_MOBILE_ORDER],
};

/** 並びの母集合（CTA を含む全項目の `to`）。順序は既定順 */
export function allNavKeys(): NavKey[] {
  return [...DEFAULT_NAV_ORDER];
}

/**
 * 永続化された生値を安全な {@link NavPrefs} へ均す。
 *
 * <p><b>消毒は復元側に置く</b>（`sanitizePageTransition` / `shouldSkipClearConfirm` と同じ型）。
 * `layout-settings` の persist には version も migrate も無いので、
 * 古い値・壊れた値がそのまま流れ込む前提で書く。</p>
 *
 * <p>⚠️ 壊れていたら<b>既定へ倒す</b> — ここでの「安全側」は「全部見える側」。
 * 並びが壊れたせいで項目が消えるほうが、既定順に戻るより悪い。</p>
 */
export function resolveNavPrefs(raw: unknown): NavPrefs {
  const src = (raw && typeof raw === 'object') ? raw as { order?: unknown; mobileOrder?: unknown } : {};
  // mergeColumnOrder が「未知を捨てる / 欠けを既定の位置へ挿す / 集合は必ず defined と一致」を保証する。
  // ＝ 保存値がどう壊れていても、項目が 1 つも失われない。
  // ⚠️ **2本を独立に既定へ倒す。** 手機の既定は PC と別物なので、
  //    手機側が未設定のときに PC の並びを流用すると、大王が決めた手機の既定が消える。
  return {
    order: sanitizeOrder(src.order, DEFAULT_NAV_ORDER),
    mobileOrder: sanitizeOrder(src.mobileOrder, DEFAULT_MOBILE_ORDER),
  };
}

type NavChannel = 'order' | 'mobileOrder';

function rawChannel(raw: unknown, channel: NavChannel): unknown[] | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const value = (raw as Record<NavChannel, unknown>)[channel];
  return Array.isArray(value) ? value : undefined;
}

/**
 * 個人端末 → 全社既定 → 内蔵既定の順で、PC/手機を<b>別々に</b>解決する。
 *
 * <p>片方だけ個人設定した人が、もう片方の全社更新まで凍結してしまわないことが C06 の本体。
 * どの層から来ても最後は {@link sanitizeOrder} を通るため、未知・欠落・重複した項目で
 * ナビの入口が消えることはない。</p>
 */
export function resolveEffectiveNavPrefs(personalRaw: unknown, companyRaw: unknown): NavPrefs {
  const personalDesktop = rawChannel(personalRaw, 'order');
  const personalMobile = rawChannel(personalRaw, 'mobileOrder');
  const companyDesktop = rawChannel(companyRaw, 'order');
  const companyMobile = rawChannel(companyRaw, 'mobileOrder');
  return {
    order: sanitizeOrder(personalDesktop ?? companyDesktop, DEFAULT_NAV_ORDER),
    mobileOrder: sanitizeOrder(personalMobile ?? companyMobile, DEFAULT_MOBILE_ORDER),
  };
}

/** 一方の個人順だけを書き換え、もう一方が未設定なら未設定のまま保つ。 */
export function withPersonalNavChannel(
  personalRaw: unknown,
  channel: NavChannel,
  value: NavKey[],
): Partial<NavPrefs> {
  const next: Partial<NavPrefs> = {};
  const desktop = rawChannel(personalRaw, 'order');
  const mobile = rawChannel(personalRaw, 'mobileOrder');
  if (desktop) next.order = desktop.filter((v): v is string => typeof v === 'string');
  if (mobile) next.mobileOrder = mobile.filter((v): v is string => typeof v === 'string');
  next[channel] = [...value];
  return next;
}

function sanitizeOrder(raw: unknown, fallback: readonly NavKey[]): NavKey[] {
  if (!Array.isArray(raw)) return [...fallback];
  const saved = raw.filter((v): v is string => typeof v === 'string');
  return mergeColumnOrder(saved, DEFAULT_NAV_ORDER);
}

/**
 * ロールで絞ったうえで、利用者の並びに従って項目を返す。
 *
 * <p>⚠️ <b>CTA（伝票入力）の扱いが 2 画面で違う。</b>
 * PC の横バーでは CTA は独立した青いボタンなので並びから外す（`includeCta: false`）。
 * 手機の底部タブでは CTA は 4 つのうちの 1 つとして数える（`includeCta: true`）。
 * <b>並び自体は 1 本のまま</b>で、読む側が取捨を決める。</p>
 */
export function orderedNavEntries(
  role: string | null,
  prefs: NavPrefs = DEFAULT_NAV_PREFS,
  opts: { includeCta?: boolean; features?: NavFeatures } = {},
): NavEntry[] {
  const roleVisible = visibleEntries(role, opts.features);
  const pool = opts.includeCta ? [CTA_ENTRY, ...roleVisible] : roleVisible;
  const visible = new Map(pool.map(e => [e.to, e]));
  const out: NavEntry[] = [];
  for (const key of prefs.order) {
    const e = visible.get(key);
    if (e) { out.push(e); visible.delete(key); }
  }
  // 並びに出てこなかったもの（＝新設された項目）は末尾ではなく、
  // mergeColumnOrder が既定位置へ挿してくれる前提。ここは保険。
  for (const e of visible.values()) out.push(e);
  return out;
}

/**
 * グループ分けを保ったまま、**グループの中だけ**を利用者の並びへ揃える。
 *
 * <p>縦サイドバーは `業務 / 経営・分析 / 設定` で束ねて畳めるようにしてある（大王の①）ので、
 * 束を跨いだ並べ替えはできない。<b>できるのは束の中の順序だけ</b>。
 * これを言わずに「縦サイドバーも並べ替えられます」と書くと、
 * 画面が約束を守れない（実際、最初そう書いて守れていなかった）。</p>
 */
export function sortWithinGroup<T extends { to: string }>(items: T[], prefs: NavPrefs = DEFAULT_NAV_PREFS): T[] {
  const rank = new Map(prefs.order.map((to, i) => [to, i]));
  const fallback = prefs.order.length;
  return [...items].sort((a, b) => (rank.get(a.to) ?? fallback) - (rank.get(b.to) ?? fallback));
}

/**
 * バーに出す分と「その他」に送る分へ割る。
 *
 * <p><b>不変条件: `bar` と `menu` を合わせると、可視項目が過不足なく 1 回ずつ現れる。</b>
 * これが「一つも消えない」の本体で、`navConfig.test.ts:119-123` が
 * モバイルについて既に固定しているものと同じ性質。</p>
 *
 * @param capacity バーに出せる個数。負や NaN は 0 として扱う（＝全部「その他」へ＝安全側）
 */
export function splitNav(
  role: string | null,
  capacity: number,
  prefs: NavPrefs = DEFAULT_NAV_PREFS,
  opts: { includeCta?: boolean } = {},
): { bar: NavEntry[]; menu: NavEntry[] } {
  const ordered = orderedNavEntries(role, prefs, opts);
  const n = Number.isFinite(capacity) ? Math.max(0, Math.floor(capacity)) : 0;
  return { bar: ordered.slice(0, n), menu: ordered.slice(n) };
}

/**
 * 手機の底部タブ。CTA を含めて先頭から `count` 個。
 *
 * <p>⚠️ 既定の prefs では<b>今日の `mobileMainTabs()` と同じ 4 件・同じ順序</b>になる。
 * `navConfig.test.ts` がそれを完全一致で固定しているので、ここが崩れると 2 例が赤くなる。</p>
 */
export function mobileTabEntries(
  role: string | null,
  prefs: NavPrefs = DEFAULT_NAV_PREFS,
  count = 4,
): NavEntry[] {
  // 手機用の並びが設定されていればそれを、無ければ PC の並びを流用する
  // （`resolveNavPrefs` を通した値なら必ず mobileOrder が入っている）
  const effective: NavPrefs = prefs.mobileOrder ? { order: prefs.mobileOrder } : prefs;
  return orderedNavEntries(role, effective, { includeCta: true }).slice(0, Math.max(0, count));
}

/** 手機の「その他」に入る分＝底部タブに出ていない全可視項目（一つも消えない） */
export function mobileMoreEntries(
  role: string | null,
  prefs: NavPrefs = DEFAULT_NAV_PREFS,
  count = 4,
): NavEntry[] {
  const tabs = new Set(mobileTabEntries(role, prefs, count).map(e => e.to));
  return visibleEntries(role).filter(e => !tabs.has(e.to));
}
