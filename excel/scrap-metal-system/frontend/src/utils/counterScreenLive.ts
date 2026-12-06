/**
 * OCR 画面中継の観る側の判断（JSX に書かない・規則⑦）。
 */

/** 束は 1 秒ごと・画面が動かなくても 2 分ごとに全体スナップショットが来る */
export const SCREEN_OFFLINE_AFTER_MS = 150_000;

export type LiveFace =
  | { kind: 'WAITING' }
  | { kind: 'LIVE'; sec: number }
  | { kind: 'OFFLINE' };

/**
 * 最後に束を受けた時刻から、中継の顔を決める。
 * 端末の画面が止まっている（客が立っているだけ）間は束が来ないので、数十秒の無音は「中継中」のまま。
 */
export function liveFace(lastReceivedAtMs: number | null, nowMs: number): LiveFace {
  if (lastReceivedAtMs == null) return { kind: 'WAITING' };
  const age = Math.max(0, nowMs - lastReceivedAtMs);
  if (age > SCREEN_OFFLINE_AFTER_MS) return { kind: 'OFFLINE' };
  return { kind: 'LIVE', sec: Math.round(age / 1000) };
}

/**
 * 生中継の再生器の基準時刻（端末の時計）。この時刻の出来事が「いま」から {@code bufferMs} 遅れて映る。
 *
 * <p>🔴 <b>最後の束の時刻をそのまま「いま」にしない</b>（2026-10-17 総司令実測: 署名後の明細が 15〜20 秒遅れ）。
 * 画面が動かない間は束が来ないので、観始めた時に手元にある最後の束は数十秒前のことがある。
 * それを「いま」と見なすと、その差がそのまま<b>観ている間ずっと</b>の遅れになる
 * （rrweb の live は基準からの経過で再生するので、後から追い付かない）。
 * 後端が最後の束を受けてから経った分だけ基準を進める。</p>
 *
 * <p>観る側の時計が後端より遅れていると経過が負になる —— その時は 0 として従来の形に留め、遅れを足さない。
 * 進んでいる時は束が予定より遅く届くだけで、届いた瞬間に映る（取りこぼさない）。</p>
 */
export function liveBaseline(lastTs: number, lastReceivedAtMs: number | null, nowMs: number, bufferMs: number): number {
  const silentMs = lastReceivedAtMs == null ? 0 : Math.max(0, nowMs - lastReceivedAtMs);
  return lastTs + silentMs - bufferMs;
}

/** 端末の画面（幅×高さ）を観る窓へ収める倍率。拡大はしない（字がにじむ） */
export function fitScale(screenW: number, screenH: number, boxW: number, boxH: number): number {
  if (screenW <= 0 || screenH <= 0 || boxW <= 0 || boxH <= 0) return 1;
  return Math.min(1, boxW / screenW, boxH / screenH);
}

/** "2026-10-16" と "14:30" と長さ（分）から、回放の [from, to]（epoch ms・JST の壁時計） */
export function replayWindow(date: string, time: string, minutes: number): { fromTs: number; toTs: number } {
  const fromTs = new Date(`${date}T${time}:00+09:00`).getTime();
  return { fromTs, toTs: fromTs + minutes * 60_000 };
}

/** 端末を選ぶ。URL で指名があればそれ、無ければ最後に動いた端末 */
export function pickDevice<T extends { deviceId: string; lastReceivedAt: string }>(
  devices: T[], wanted: string | null, current: string | null): string | null {
  if (wanted && devices.some((d) => d.deviceId === wanted)) return wanted;
  if (current && devices.some((d) => d.deviceId === current)) return current;
  if (devices.length === 0) return current;
  return [...devices].sort((a, b) => b.lastReceivedAt.localeCompare(a.lastReceivedAt))[0].deviceId;
}
