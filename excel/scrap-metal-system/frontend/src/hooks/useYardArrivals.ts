import { useEffect } from 'react';
import { create } from 'zustand';
import { yardArrivalApi, type YardArrival, type YardArrivalSnapshot } from '../api/yardArrivals';
import { sameArrivals } from '../utils/yardArrival';

/**
 * 来場カメラの来車を長ポーリング（{@code /yard/arrivals/wait}・後端は最大 25 秒待つ）で追う。
 * 作りは秤（{@code useScaleLive}）と同じ:
 *
 * <ul>
 *   <li>開単頁が何枚開いていても待ちは 1 本だけ（参照を数え、最後の 1 枚が閉じたら止める）</li>
 *   <li>後端の読み取りが切（本番の既定）の間は待たない：60 秒に 1 回だけ聞き、切のままなら姿を置き換えない</li>
 *   <li>後端に口が無い（未配布で 404）・権限が無い（403）なら 5 分は聞かない</li>
 *   <li>通信の失敗は 3 秒あけて聞き直し、その間は並びを捨てる（もう伝票になったかもしれない車を預填しない）</li>
 * </ul>
 *
 * <p>待ちの返事は車が動かなくても 25 秒ごとに来る。並びの中身が同じなら前の配列を使い回すので、
 * {@code useYardArrivalList} を読む画面は車が動いた時だけ描き直される。</p>
 */

interface YardArrivalState {
  snapshot: YardArrivalSnapshot | null;
  set: (snapshot: YardArrivalSnapshot | null) => void;
}

/** 前の並びと中身が同じなら、前の配列をそのまま持たせる */
function keepSameList(prev: YardArrivalSnapshot | null, next: YardArrivalSnapshot | null): YardArrivalSnapshot | null {
  if (!prev || !next) return next;
  const arrivals = next.arrivals ?? [];
  return sameArrivals(prev.arrivals, arrivals) ? { ...next, arrivals: prev.arrivals } : { ...next, arrivals };
}

export const useYardArrivalStore = create<YardArrivalState>((set) => ({
  snapshot: null,
  set: (snapshot) => set((state) => ({
    snapshot: snapshot ? keepSameList(state.snapshot, { ...snapshot, arrivals: snapshot.arrivals ?? [] }) : null,
  })),
}));

/** 読み取りが切の間に聞き直す間隔 */
export const OFF_RECHECK_MS = 60_000;
export const RETRY_MS = 3_000;
export const MISSING_PAUSE_MS = 5 * 60_000;

let users = 0;
let stop: (() => void) | null = null;

function statusCode(error: unknown): number | undefined {
  const e = error as { status?: number; response?: { status?: number } } | null;
  return e?.response?.status ?? e?.status;
}

/** 来車を読む口。first は待たずに今の並び */
export interface YardArrivalFeed {
  first(signal: AbortSignal): Promise<YardArrivalSnapshot>;
  wait(after: string, signal: AbortSignal): Promise<YardArrivalSnapshot>;
}

/** 待ちの輪を 1 本回す。返り値で止める（止めたら並びを null へ） */
export function startYardArrivalLoop(
  feed: YardArrivalFeed,
  set: (snapshot: YardArrivalSnapshot | null) => void,
): () => void {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const sleep = (ms: number) => new Promise<void>((resolve) => { timer = setTimeout(resolve, ms); });
  void (async () => {
    let token: string | null = null;
    let wasOff = false;
    while (!abort.signal.aborted) {
      try {
        const snapshot: YardArrivalSnapshot =
          token == null ? await feed.first(abort.signal) : await feed.wait(token, abort.signal);
        if (abort.signal.aborted) return;
        const off = snapshot.enabled !== true;
        // 切のままなら前の姿を残す（token・時刻が動いても切の画面は同じ＝描き直さない）
        if (!(off && wasOff)) set(snapshot);
        wasOff = off;
        if (off || !snapshot.token) {
          token = null;
          await sleep(OFF_RECHECK_MS);
        } else {
          token = snapshot.token;
        }
      } catch (error) {
        if (abort.signal.aborted) return;
        set(null);
        wasOff = false;
        token = null;
        const code = statusCode(error);
        await sleep(code === 404 || code === 403 ? MISSING_PAUSE_MS : RETRY_MS);
      }
    }
  })();
  return () => {
    abort.abort();
    if (timer) clearTimeout(timer);
    set(null);
  };
}

const pcFeed: YardArrivalFeed = {
  first: (signal) => yardArrivalApi.list(signal),
  wait: (after, signal) => yardArrivalApi.wait(after, signal),
};

function useYardArrivalLoop(): void {
  useEffect(() => {
    users += 1;
    if (users === 1) stop = startYardArrivalLoop(pcFeed, (s) => useYardArrivalStore.getState().set(s));
    return () => {
      users -= 1;
      if (users === 0) { stop?.(); stop = null; }
    };
  }, []);
}

const NONE: readonly YardArrival[] = [];

/**
 * まだ伝票になっていない来車（新しく写った順）。読み取りが切・取得前・失敗中は空。
 * 車が動いた時だけ描き直される。
 */
export function useYardArrivalList(): readonly YardArrival[] {
  useYardArrivalLoop();
  return useYardArrivalStore((s) => (s.snapshot?.enabled === true ? s.snapshot.arrivals : NONE));
}

/** 状態の表示用（☰ の中）。読み取りが入っているか・カメラの代理が生きているか */
export function useYardArrivalStatus(): { enabled: boolean; cameraOnline: boolean } {
  useYardArrivalLoop();
  const enabled = useYardArrivalStore((s) => s.snapshot?.enabled === true);
  const cameraOnline = useYardArrivalStore((s) => s.snapshot?.cameraOnline === true);
  return { enabled, cameraOnline };
}

/**
 * 今の並びを聞き直す。伝票を保存した直後に呼ぶ（保存では待ちが起きないので、次の車を待たずに並びから消す）。
 * 誰も聞いていない・読み取りが切のときは何もしない。失敗は黙って捨てる（待ちの輪が追いつく）。
 */
export async function refreshYardArrivals(): Promise<void> {
  if (users === 0 || useYardArrivalStore.getState().snapshot?.enabled !== true) return;
  try {
    const snapshot = await yardArrivalApi.list();
    if (users > 0) useYardArrivalStore.getState().set(snapshot);
  } catch {
    // 待ちの輪が次の返事で追いつく
  }
}

/** 「この車は不要」。返ってきた並びをそのまま置く */
export async function dismissYardArrival(id: number): Promise<void> {
  const snapshot = await yardArrivalApi.dismiss(id);
  if (users > 0) useYardArrivalStore.getState().set(snapshot);
}

/** 外したのを戻す */
export async function restoreYardArrival(id: number): Promise<void> {
  const snapshot = await yardArrivalApi.restore(id);
  if (users > 0) useYardArrivalStore.getState().set(snapshot);
}
