import type { ProfileGapItem } from '../api/customerProfileGaps';

/**
 * 待办の 1 行を名指す鍵。<b>法人の司機は 1 人 1 行</b>（Q-20261009-05 F9）なので、顧客だけでは行を見分けられない ——
 * 顧客で鍵を作ると、司機 A の「確認」を押したのに司機 B の面が開く・押した行と別の行が「処理中」になる。
 */
export function gapKey(item: Pick<ProfileGapItem, 'customerId' | 'contactId' | 'side'>): string {
  return `${item.customerId}-${item.contactId ?? ''}-${item.side ?? ''}`;
}
