import type { TranslationKey } from '../i18n/types';
import type { HomeSummary } from '../api/statistics';
import { needsSyncBanner, type DashboardCheckKey, type DashboardCheckValues } from './dashboardChecks';
import { dedupeAlerts, foldDailyRoundTrips, splitActionable } from './priceAlertLabel';

/**
 * ホーム「要対応」の中身（首页改版 D 草稿 DWEqpf2Bcgwf6Q75UatJiv・大王 11-06 全推荐）。
 *
 * <ul>
 *   <li>8 項目を確かめる: 印刷・買掛・売掛・後日払い・伝票の残・同期・日結・相場。</li>
 *   <li>読めなかった項目は「確認した N / 8」と名前で言う。<b>読めない＝異常なし、にしない</b>。</li>
 *   <li>買掛は期限から 8 日以上で赤、1〜7 日で黄（大王 11-06 卡①）。印刷失敗・日結の差額も赤。</li>
 *   <li>相場は「お知らせ」として最後に置き、件数に数えない（同 卡）。</li>
 * </ul>
 * 判断は全部ここ（JSX に条件を埋めない・並行窓口の作法 6）。
 */

export type HomeCheck = 'print' | 'payable' | 'receivable' | 'payLater' | 'stale' | 'sync' | 'cashClose' | 'alerts';

/** 画面に並べる順＝この順で「確認した」の印を付ける */
export const HOME_CHECKS: HomeCheck[] = ['print', 'payable', 'receivable', 'payLater', 'stale', 'sync', 'cashClose', 'alerts'];

export const HOME_CHECK_NAME: Record<HomeCheck, TranslationKey> = {
  print: 'home.check.print',
  payable: 'home.check.payable',
  receivable: 'home.check.receivable',
  payLater: 'home.check.payLater',
  stale: 'home.check.stale',
  sync: 'home.check.sync',
  cashClose: 'home.check.cashClose',
  alerts: 'home.check.alerts',
};

/** 既存の検査キー → ホームの項目 */
const FROM_CHECK_KEY: Record<DashboardCheckKey, HomeCheck> = {
  printFailed: 'print', payable: 'payable', receivable: 'receivable', payLater: 'payLater', sync: 'sync', alerts: 'alerts',
};

export type AttentionLevel = 'red' | 'amber' | 'info';

export interface AttentionItem {
  check: HomeCheck;
  level: AttentionLevel;
  titleKey: TranslationKey;
  /** 2 行目（金額・内訳）。無ければ出さない */
  subKey?: TranslationKey;
  params: Record<string, string | number>;
  /** 右端の数（件・枚） */
  valueKey: TranslationKey;
  to: string;
}

export interface HomeAttention {
  items: AttentionItem[];
  /** 相場（info）を除いた件数 —— 見出しの丸に出す */
  count: number;
  unread: HomeCheck[];
  checked: number;
  /** 見出しの色。読めない項目があれば少なくとも黄（「なし」と言わない） */
  tone: 'red' | 'amber' | 'clear' | 'unknown';
}

const LEVEL_ORDER: Record<AttentionLevel, number> = { red: 0, amber: 1, info: 2 };

export function buildHomeAttention(input: {
  values: DashboardCheckValues;
  failed: DashboardCheckKey[];
  home: HomeSummary | null;
  /** /stats/home 自体が読めなかった（伝票の残・日結が読めない） */
  homeFailed: boolean;
  printQueueUrl: string;
}): HomeAttention {
  const { values: v, home } = input;
  const unread = new Set<HomeCheck>(input.failed.map(k => FROM_CHECK_KEY[k]));
  if (input.homeFailed || !home || home.staleSaved == null) unread.add('stale');
  if (input.homeFailed || !home || home.cashClose == null) unread.add('cashClose');
  const items: AttentionItem[] = [];
  const yen = (n: number) => Math.round(n).toLocaleString('ja-JP');

  if (!unread.has('print') && v.printFailed > 0) {
    items.push({ check: 'print', level: 'red', titleKey: 'home.item.printFailed', subKey: 'home.item.printFailed.sub', params: { count: v.printFailed }, valueKey: 'home.value.count', to: input.printQueueUrl });
  }

  const p = v.payable;
  if (!unread.has('payable') && p) {
    const longCount = p.overdueLongCount;
    if (longCount == null) {
      // 旧サーバー: 8 日の内訳が無い → 超過はまとめて黄（赤と偽らない・黙らない）
      if (p.overdueCount > 0) items.push({ check: 'payable', level: 'amber', titleKey: 'home.item.payableOverdue', subKey: 'home.item.amount', params: { count: p.overdueCount, amount: yen(p.overdueAmount) }, valueKey: 'home.value.count', to: '/payables' });
    } else {
      const shortCount = p.overdueCount - longCount;
      const shortAmount = p.overdueAmount - (p.overdueLongAmount ?? 0);
      if (longCount > 0) items.push({ check: 'payable', level: 'red', titleKey: 'home.item.payableLong', subKey: 'home.item.amount', params: { count: longCount, amount: yen(p.overdueLongAmount ?? 0) }, valueKey: 'home.value.count', to: '/payables' });
      if (shortCount > 0) items.push({ check: 'payable', level: 'amber', titleKey: 'home.item.payableShort', subKey: 'home.item.amount', params: { count: shortCount, amount: yen(shortAmount) }, valueKey: 'home.value.count', to: '/payables' });
    }
    if (p.dueTodayCount > 0) items.push({ check: 'payable', level: 'amber', titleKey: 'home.item.payableDueToday', subKey: 'home.item.amount', params: { count: p.dueTodayCount, amount: yen(p.dueTodayAmount) }, valueKey: 'home.value.count', to: '/payables' });
    if ((p.detachedCount ?? 0) > 0) items.push({ check: 'payable', level: 'amber', titleKey: 'home.item.payableDetached', params: { count: p.detachedCount! }, valueKey: 'home.value.count', to: '/payables' });
  }

  const r = v.receivable;
  if (!unread.has('receivable') && r && r.overdueCount > 0) {
    items.push({ check: 'receivable', level: 'amber', titleKey: 'home.item.receivableOverdue', subKey: 'home.item.amount', params: { count: r.overdueCount, amount: yen(r.overdueAmount) }, valueKey: 'home.value.count', to: '/receivables' });
  }

  const pl = v.payLater;
  if (!unread.has('payLater') && pl && (pl.dueToday > 0 || pl.overdue > 0)) {
    items.push({ check: 'payLater', level: 'amber', titleKey: pl.overdue > 0 ? 'home.item.payLaterOverdue' : 'home.item.payLaterToday', params: { count: pl.dueToday + pl.overdue }, valueKey: 'home.value.count', to: '/pay-later' });
  }

  const st = home?.staleSaved;
  if (!unread.has('stale') && st && st.purchase + st.sale > 0) {
    items.push({ check: 'stale', level: 'amber', titleKey: 'home.item.staleSaved', subKey: 'home.item.staleSaved.sub', params: { count: st.purchase + st.sale, purchase: st.purchase, sale: st.sale }, valueKey: 'home.value.slips', to: '/history' });
  }

  if (!unread.has('sync') && needsSyncBanner(v.sync)) {
    items.push({ check: 'sync', level: v.sync!.todayStatus === 'ALERT' ? 'red' : 'amber', titleKey: 'home.item.sync', params: {}, valueKey: 'home.value.none', to: '/sync-health' });
  }

  const cc = home?.cashClose;
  if (!unread.has('cashClose') && cc) {
    if (cc.closed && cc.difference != null && cc.difference !== 0) {
      items.push({ check: 'cashClose', level: 'red', titleKey: cc.today ? 'home.item.cashDiffToday' : 'home.item.cashDiffYesterday', subKey: 'home.item.cashDiff.sub', params: { amount: (cc.difference > 0 ? '+' : '−') + '¥' + yen(Math.abs(cc.difference)) }, valueKey: 'home.value.none', to: '/cash' });
    } else if (!cc.closed && !cc.today && cc.activity) {
      items.push({ check: 'cashClose', level: 'amber', titleKey: 'home.item.cashUnclosed', params: {}, valueKey: 'home.value.none', to: '/cash' });
    }
  }

  // 旧横幅と同じ畳み方: 1 日 2 回の取得で生じる往復は動いていない・品目不明は判断に使えない（数えない）
  const alertCount = unread.has('alerts') ? 0 : splitActionable(foldDailyRoundTrips(dedupeAlerts(v.alerts))).actionable.length;
  if (alertCount > 0) {
    items.push({ check: 'alerts', level: 'info', titleKey: 'home.item.alerts', subKey: 'home.item.alerts.sub', params: { count: alertCount }, valueKey: 'home.value.count', to: '/products' });
  }

  items.sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]);
  const counted = items.filter(i => i.level !== 'info');
  const unreadList = HOME_CHECKS.filter(c => unread.has(c));
  const tone: HomeAttention['tone'] = counted.some(i => i.level === 'red') ? 'red'
    : counted.length > 0 ? 'amber'
    : unreadList.length > 0 ? 'unknown' : 'clear';
  return { items, count: counted.length, unread: unreadList, checked: HOME_CHECKS.length - unreadList.length, tone };
}

/**
 * 「再確認」で /stats/home も読み直すか: 丸ごと落ちた時だけでなく、欄ごとの null
 * （今日・今月・保存のまま・日結のどれかが取れなかった）でも読み直す。読めない欄を放置しない。
 */
export function homeNeedsRefetch(home: HomeSummary | null, homeFailed: boolean): boolean {
  if (homeFailed || !home) return true;
  return home.day == null || home.month == null || home.staleSaved == null || home.cashClose == null;
}

/** 今日の比較: 先週同曜が 0 か取れなければ「比較なし」（NEW や +∞% を出さない） */
export function weekCompare(current: number, previous: number | null): { pct: number } | null {
  if (previous == null || previous <= 0) return null;
  return { pct: ((current - previous) / previous) * 100 };
}
