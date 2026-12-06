import type { TranslateParams, TranslationKey } from '../i18n';

export type SlackTestStatus = 'SENT' | 'FAILED' | 'NOT_SET';

const TARGETS = ['DEFAULT', 'PURCHASE', 'SALE', 'REPORT'] as const;

/**
 * Slack テスト送信の宛先ごとの結果を 1 行にする（例「既定 ✓・#買取伝票 ✓・#販売伝票 未設定」）。
 * 以前は既定の Webhook 1 本しか試さず、#買取伝票／#販売伝票の欄が間違っていても「成功」と出た
 * （2026-10-18 大王「发送成功了，但是那两个频道收不到东西」）。results が無い（旧サーバー）なら空文字。
 */
export function formatSlackTestResults(
  results: Partial<Record<string, SlackTestStatus>> | undefined,
  t: (key: TranslationKey, params?: TranslateParams) => string,
): string {
  if (!results) return '';
  return TARGETS.filter((k) => results[k])
    .map((k) => `${t(`notifications.test.slackTarget.${k}` as TranslationKey)} ${t(`notifications.test.slackStatus.${results[k]}` as TranslationKey)}`)
    .join('・');
}
