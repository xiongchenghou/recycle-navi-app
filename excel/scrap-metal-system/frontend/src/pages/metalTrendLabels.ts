import type { Locale, TranslationKey, TranslateParams } from '../i18n';
import { endsToday, formatMd, type TrendDir, type TrendGroupId, type TrendMetal, type TrendPeriodId, type TrendSlice, type TrendSummary } from '../utils/metalTrend';

/**
 * 「相場のうごき」頁（/trend）の言葉の対応表。縦の一列（手機・紙）と全画面（柜台の横長の画面）の両方が読む ——
 * 片方だけ言葉を直して、同じ相場が 2 つの言い方で出ないように 1 か所に置く。
 */

export type T = (key: TranslationKey, params?: TranslateParams) => string;

/** 言語の釦は、その言語自身の呼び名で書く（いまの表示言語に訳さない） */
export const LANG_BUTTONS: readonly { code: Locale; label: string }[] = [
  { code: 'ja-JP', label: '日本語' },
  { code: 'zh-CN', label: '中文' },
  { code: 'en-US', label: 'EN' },
];

export const GROUP_KEY: Record<TrendGroupId, TranslationKey> = {
  copper: 'publicTrend.group.copper',
  brass: 'publicTrend.group.brass',
  aluminum: 'publicTrend.group.aluminum',
  stainless: 'publicTrend.group.stainless',
  wire: 'publicTrend.group.wire',
};
export const METAL_KEY: Record<TrendMetal, TranslationKey> = {
  COPPER: 'publicTrend.metal.COPPER',
  ALUMINUM: 'publicTrend.metal.ALUMINUM',
  NICKEL: 'publicTrend.metal.NICKEL',
};
/** 「真鍮の値段は銅の相場に連動します」の一言（銅・アルミは相場そのものなので要らない） */
export const LINK_KEY: Partial<Record<TrendGroupId, TranslationKey>> = {
  brass: 'publicTrend.link.brass',
  stainless: 'publicTrend.link.stainless',
  wire: 'publicTrend.link.wire',
};
/** 全画面の一覧の札に入る短い版（「銅相場に連動」）。札の幅に 1 行で収まる長さ */
export const LINK_SHORT_KEY: Partial<Record<TrendGroupId, TranslationKey>> = {
  brass: 'publicTrend.stage.link.COPPER',
  stainless: 'publicTrend.stage.link.NICKEL',
  wire: 'publicTrend.stage.link.COPPER',
};
export const PERIOD_KEY: Record<TrendPeriodId, { name: TranslationKey; within: TranslationKey; ago: TranslationKey }> = {
  w1: { name: 'publicTrend.period.w1', within: 'publicTrend.periodIn.w1', ago: 'publicTrend.periodAgo.w1' },
  m1: { name: 'publicTrend.period.m1', within: 'publicTrend.periodIn.m1', ago: 'publicTrend.periodAgo.m1' },
  m3: { name: 'publicTrend.period.m3', within: 'publicTrend.periodIn.m3', ago: 'publicTrend.periodAgo.m3' },
  y1: { name: 'publicTrend.period.y1', within: 'publicTrend.periodIn.y1', ago: 'publicTrend.periodAgo.y1' },
};
export const DIR_KEY: Record<TrendDir, TranslationKey> = {
  up: 'publicTrend.dir.up',
  down: 'publicTrend.dir.down',
  flat: 'publicTrend.dir.flat',
};
export const ARROW: Record<TrendDir, string> = { up: '▲', down: '▼', flat: '→' };
export const DIR_CLASS: Record<TrendDir, string> = { up: 'mt-up', down: 'mt-down', flat: 'mt-flat' };

export interface PeriodWords {
  /** 「この1か月で」（記録が期間より短ければ「9/1 から」） */
  within: string;
  /** 「1か月前」（記録が期間より短ければ最初の日「9/1」） */
  ago: string;
  /** 線の終わりの日（今日なら「今日」） */
  end: string;
}

/** 期間の言い方。記録が期間より短いときは「この1年で」「1年前」と言わず、在る最初の日を言う */
export function periodWords(t: T, periodId: TrendPeriodId, slice: TrendSlice, summary: TrendSummary | null): PeriodWords {
  const keys = PERIOD_KEY[periodId];
  const short = summary !== null && slice.short;
  return {
    within: short ? t('publicTrend.since', { date: formatMd(summary.fromDate) }) : t(keys.within),
    ago: short ? formatMd(summary.fromDate) : t(keys.ago),
    end: summary ? (endsToday(summary.toDate) ? t('publicTrend.today') : formatMd(summary.toDate)) : '',
  };
}
