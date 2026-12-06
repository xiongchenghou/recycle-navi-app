import type { CounterNoFrameReason } from './counterIdRead';

/**
 * 扫描枠に「絵が在るか」と、無いときの次の一手（白屏の修理・2026-11-06）。
 *
 * <p>🔴 {@code camera === 'READY'} は「流を持っている」しか意味しない。流は ended ではないのに絵を出さないことがあり
 * （本番録画 11-04〜06: 3 起 8 回。流が止まった原因は未解明）、そのとき枠は白いまま {@code capture()} は null を返す。</p>
 *
 * <p>⚠️ 判定に {@code play} 事象を使わない。録画の媒体事象は間引かれ、健康な便の大半にも play の記録が無い（103 回中 74 回）。</p>
 */

/** 絵が無いまま、これを過ぎたら開き直す。開いた直後の最初のコマ待ちで誤爆しない長さ（実機の再読込は約 1 秒で絵が出た） */
export const SCAN_NO_PICTURE_GRACE_MS = 3000;

/**
 * 自動で開き直す上限（客 1 人につき）。尽きたら係員の札へ倒す。
 * 🔴 iPad の Chrome は getUserMedia のたびに許可の窓を出し得る（BOARD #8）ので、無限に繰り返さない。
 */
export const SCAN_MAX_AUTO_REOPEN = 2;

/** getUserMedia が返ってこないと見なす長さ。初回の許可の窓で人が迷う時間より長くする */
export const SCAN_OPENING_TIMEOUT_MS = 15000;

/** HTMLMediaElement.HAVE_CURRENT_DATA。jsdom でも定数を当てにしないよう数で持つ */
const HAVE_CURRENT_DATA = 2;

export function videoHasPicture(v: Pick<HTMLVideoElement, 'videoWidth' | 'videoHeight' | 'readyState'>): boolean {
  return v.videoWidth > 0 && v.videoHeight > 0 && v.readyState >= HAVE_CURRENT_DATA;
}

export type NoPictureAction = 'WAIT' | 'REOPEN' | 'GIVE_UP';

export function decideNoPicture(opts: { noPictureMs: number; autoReopens: number }): NoPictureAction {
  if (opts.noPictureMs < SCAN_NO_PICTURE_GRACE_MS) return 'WAIT';
  return opts.autoReopens < SCAN_MAX_AUTO_REOPEN ? 'REOPEN' : 'GIVE_UP';
}

/**
 * 読み取りが NO_FRAME だったときの次の一手。
 *
 * <p>🔴 NO_IMAGE ＝ 映像が来ていない。客が置き直しても直らないので「置き直し」と言わない。
 * NOT_CROPPED ＝ 映像は在るが札が見当たらないので、今までどおり置き直し（出口は段 5-a）。</p>
 */
export function noFrameNextStep(reason: CounterNoFrameReason, testButton: boolean): 'RETRY' | 'REOPEN_CAMERA' {
  return reason === 'NO_IMAGE' && !testButton ? 'REOPEN_CAMERA' : 'RETRY';
}
