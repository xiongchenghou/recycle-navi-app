import { useI18n } from '../i18n/useI18n';
import type { TranslationKey } from '../i18n/types';
import type { OffSlipHandOver } from '../utils/offSlipCharges';

/**
 * 印刷確認・出納帳記入の弹窗の赤い注意枠（裁定 138〔仮番〕問 1・D 草稿 SRLjKLm638AWxJNFJjtcA9 ④ A）。
 * 弹窗を開いた時から在る（後から挿し込んで釦を押し下げない・裁定 111）。別収費用の無い伝票では出さない。
 */
export default function OffSlipChargeReminder({ face }: { face: OffSlipHandOver }) {
  const { t } = useI18n();
  const amount = `¥${face.total.toLocaleString()}`;
  return (
    <div role="note" data-testid="off-slip-reminder" data-collect={face.collectInCash ? 'cash' : 'drawer'}
      className="rounded-xl border-2 border-red-600 bg-red-50 px-4 py-3 text-red-700 dark:border-red-400 dark:bg-red-950/50 dark:text-red-300">
      <div className="text-2xl font-black leading-snug">
        {t(face.collectInCash ? 'offSlip.remind.nonCash' : 'offSlip.remind.cash', { amount })}
      </div>
      <div className="mt-1 text-base font-bold text-content">
        {t(face.collectInCash ? 'offSlip.remind.nonCashNote' : 'offSlip.remind.cashNote', { amount })}
      </div>
    </div>
  );
}

/** 主釦の字の頭（「ゴミ代を袋へ入れた ― 記入する」）。別収費用が無ければそのまま */
export function offSlipPrimaryLabel(face: OffSlipHandOver | null, label: string, t: (k: TranslationKey) => string): string {
  if (!face) return label;
  return `${t(face.collectInCash ? 'offSlip.button.nonCash' : 'offSlip.button.cash')} ― ${label}`;
}
