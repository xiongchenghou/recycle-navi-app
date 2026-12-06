import type { TranslationKey } from '../i18n/types';
import type { CounterDrinkPay } from './counterDrinkPerk';

/**
 * 明細を確かめた後の緑の帯の 3 段目（大王 2026-11-10 問答卡 Q3・〔仮番〕裁定）。
 *
 * - 印刷後の秒読みが在るとき: 「あと n 秒…」（11-10「印刷後 30 秒で自動で閉じる」・ここは変えない）
 * - 秒読みが無く、買取の現金（{@code counterDrinkPay}＝p17 のお礼の声と同じ判断。支払方法の鍵が無く印紙の行が在れば現金）: 「お支払いと伝票は係員がお持ちします…」
 * - それ以外（月結・振込・後払い・販売・わからない）: 「伝票は係員がお持ちします…」
 *
 * 「わからない」を伝票の句へ寄せるのは、現金の句が「お金を持って来る」と約束してしまうから
 * （払わない客に約束した句を見せるほうが、払う客に伝票の句を見せるより害が大きい）。
 */
export function counterDetailsClosingLine(i: {
  autoCloseSeconds: number | null | undefined;
  /** {@code counterDrinkPay} の答え（声と帯で口径を分けない）。無ければ伝票 */
  pay?: CounterDrinkPay | null;
  slipType?: string | null;
}): { key: TranslationKey; params?: { n: number } } {
  if (i.autoCloseSeconds != null) return { key: 'counterTablet.details.closesIn', params: { n: i.autoCloseSeconds } };
  if (i.pay === 'CASH' && i.slipType !== 'SALE') return { key: 'counterTablet.details.awaitingCash' };
  return { key: 'counterTablet.details.awaitingSlip' };
}
