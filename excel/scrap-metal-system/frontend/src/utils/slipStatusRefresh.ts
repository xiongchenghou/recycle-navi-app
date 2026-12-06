import type { SlipStatus } from '../types';
import { isReprintStatus } from './slipActionOptions';

/**
 * 開いているタブが「まだ刷っていない」と思っている伝票を、別の画面（取引履歴の詳細・別のブラウザタブ）で
 * 刷った・記帳した・作廃したときに、後端の状態を採るか（JW-102886・11-08 本番）。
 * 進む方向だけ採る —— 後端が未印刷で画面が印刷済みのとき（保存の往復中など）は画面を戻さない。
 * 画面に未保存の手直し（isDirty・保存中）があるときは採らない —— 採ると未保存の金額に「印刷済」を被せて錠を掛けてしまう
 * （印刷済みの状態は手直しを確かめないため）。その手直しは保存の時に後端の衝突として出る。
 */
export function adoptServerSlipStatus(local: SlipStatus | string | null | undefined, server: SlipStatus | string | null | undefined,
  hasUnsavedEdits = false): SlipStatus | null {
  if (hasUnsavedEdits || isReprintStatus(local) || !isReprintStatus(server)) return null;
  return server as SlipStatus;
}
