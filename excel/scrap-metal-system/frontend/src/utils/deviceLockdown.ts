/**
 * 端末（受付 iPad・外場タブレット）の「一時停止」状態（裁定 300）。
 *
 * - 端末の通路が 423 `lockdown:true` を返したら止める
 * - 錠の検査を通ったと分かる応答が来たら（解除後の 200 / 401 / 403 など）戻す
 * - 5xx（後端が錠の状態を読めない 503・関門の 502/504）と通信そのものの失敗（応答なし）では動かさない＝止めたまま
 * - 止まっている間は画面の上に停止画面を被せるだけ。下の画面は外さない ⇒ 解除で自動的に元の画面へ戻る
 * - 端末の鍵は捨てない（受付は 401/403 だけ・外場は 401 だけで鍵を捨てる。423 はどちらでもない）
 */
import { isLockdownResponse } from './emergencyLock';

type Listener = (locked: boolean) => void;

let locked = false;
const listeners = new Set<Listener>();

function set(next: boolean) {
  if (next === locked) return;
  locked = next;
  listeners.forEach(fn => fn(locked));
}

/** 端末の通路の HTTP 応答を 1 つ見る。status が無い（通信失敗）・5xx（解けた証拠にならない）なら止める側にしか動かさない */
export function noteDeviceResponse(status: number | undefined | null, data: unknown): void {
  if (typeof status !== 'number' || status <= 0) return;
  if (isLockdownResponse(status, data)) { set(true); return; }
  if (status >= 500) return;
  set(false);
}

export function isDeviceLockedDown(): boolean {
  return locked;
}

export function subscribeDeviceLockdown(fn: Listener): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** テスト用 */
export function resetDeviceLockdownForTest(): void {
  locked = false;
  listeners.clear();
}

/**
 * fetch を包み、端末の通路の応答を見張る（外場は axios でなく fetch を差し込む）。
 * 423 のときだけ本文を写しで読む（本体の response は呼び出し側へそのまま返す）。
 */
export function lockdownObservingFetch(inner: typeof fetch): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await inner(input, init);
    if (response.status === 423) {
      let body: unknown = null;
      try { body = await response.clone().json(); } catch { /* 本文が JSON でなければ緊急ロックではない */ }
      noteDeviceResponse(response.status, body);
    } else {
      noteDeviceResponse(response.status, null);
    }
    return response;
  }) as typeof fetch;
}

/** 止まっている間に確かめる間隔（解除を見つけて元の画面へ戻るまでの最長） */
export const LOCKDOWN_PROBE_MS = 5000;

/**
 * 止まっている間、鍵を付けずに端末の通路を 1 回叩いて今の状態を確かめる。
 * ロック中なら 423・解除後は 401/403 など（鍵が無いので中身は動かない）→ どちらでも noteDeviceResponse が決める。
 */
export async function probeDeviceLockdown(url: string, init: RequestInit, fetchImpl: typeof fetch = fetch): Promise<void> {
  try {
    const response = await fetchImpl(url, { ...init, cache: 'no-store' });
    let body: unknown = null;
    if (response.status === 423) {
      try { body = await response.json(); } catch { /* 本文が読めない */ }
    }
    noteDeviceResponse(response.status, body);
  } catch {
    /* 通信できない間は止めたまま */
  }
}
