import { useI18n } from '../i18n/useI18n';
import type { I18nContextValue } from '../i18n/LanguageProvider';
import type { PayBreakdown } from '../utils/slipCashAdjustments';

const yen = (n: number) => `¥${n.toLocaleString()}`;

/** 裁定 152〔仮番〕の小字一行の文言を「差し引く物」と「→ 結果」の 2 片で（PC 開単と受付 iPad で同じ） */
export function payBreakdownParts(b: PayBreakdown, t: I18nContextValue['t']): [string, string] {
  const items: string[] = [];
  if (b.stamp != null) items.push(t('slip.totalBreakdown.stamp', { amount: yen(b.stamp) }));
  if (b.gomi != null) items.push(t('slip.totalBreakdown.gomi', { amount: yen(b.gomi) }));
  const result = b.result.kind === 'collect'
    ? t('slip.totalBreakdown.collect', { amount: yen(b.result.amount) })
    : t('slip.totalBreakdown.cash', { amount: yen(b.result.amount) });
  const head = b.bundleTotal != null ? t('slip.totalBreakdown.bundle', { amount: yen(b.bundleTotal) }) : '';
  return [`${head}${items.join(t('slip.totalBreakdown.sep'))}`, result];
}

export function payBreakdownText(b: PayBreakdown, t: I18nContextValue['t']): string {
  return payBreakdownParts(b, t).join(' ');
}

/**
 * 開単の合計欄、大きな伝票合計の下の小字一行（裁定 152〔仮番〕）。差し引いた額は系統の参考なので合計より目立たせない。
 * 🔴 text-[10px] を使わない —— 大条の格子（index.css）が文字色を灰へ上書きする（RevenueStampNotice と同じ理由）
 * 欄が狭い（1280 幅で約 250px）ときだけ「→ 現金交付」の前で折り返す —— 一行のままだと隣の消費税の欄へはみ出して重なった
 */
export default function PayBreakdownLine({ breakdown }: { breakdown: PayBreakdown }) {
  const { t } = useI18n();
  const [deducts, result] = payBreakdownParts(breakdown, t);
  return (
    <div data-testid="slip-pay-breakdown" className="mt-1 text-[12px] leading-[15px] font-medium text-content-secondary tabular-nums">
      <span className="whitespace-nowrap">{deducts}</span> <span className="whitespace-nowrap">{result}</span>
    </div>
  );
}
