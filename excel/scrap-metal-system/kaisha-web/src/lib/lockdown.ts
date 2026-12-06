/**
 * 緊急ロック（裁定 300）の端末側の状態。後端は照会の端点に 423 {"lockdown":true} を返す。
 * 端末の Cookie はそのまま残す（解除されたら元どおり使える）。錠の検査を通ったと分かる応答（5xx 以外）が 1 回でも返れば解けたとみなす。
 * 5xx（後端が錠の状態を読めない 503・関門の 502/504）は解けた証拠にならないので止めたまま。
 */
let locked = false;
const listeners = new Set<() => void>();

/** 423 かつ本文に lockdown:true のときだけ「止められた」（ふつうの 423 や別の失敗と混ぜない） */
export function isLockdownResponse(status: number | undefined, data: unknown): boolean {
  return status === 423 && typeof data === 'object' && data !== null && (data as { lockdown?: unknown }).lockdown === true;
}

/** 応答を 1 つ見るたびに呼ぶ。通信不能（status なし）は判断材料にしない・5xx は止める側にしか動かさない */
export function noteResponse(status: number | undefined, data: unknown): void {
  if (!status || status <= 0) return;
  const next = isLockdownResponse(status, data);
  if (!next && status >= 500) return;
  if (next === locked) return;
  locked = next;
  listeners.forEach((l) => l());
}

export function isLockedDown(): boolean {
  return locked;
}

export function subscribeLockdown(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 止まっている間に今の状態を確かめる間隔 */
export const LOCKDOWN_PROBE_MS = 5000;

export function resetLockdownForTest(): void {
  locked = false;
  listeners.clear();
}
