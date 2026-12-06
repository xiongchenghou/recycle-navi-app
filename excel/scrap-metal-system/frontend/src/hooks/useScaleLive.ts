import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { scaleApi, type ScaleBoth } from '../api/scale';
import { scaleLiveOn } from '../utils/scaleTake';

/**
 * 秤の今の姿を長ポーリング（{@code /scale/wait}・後端は最大 25 秒待つ）で追う。
 *
 * <p>開単頁が何枚開いていても待ちは 1 本だけ（参照を数え、最後の 1 枚が閉じたら止める）。
 * 開関が両方 OFF の間は待たない：60 秒に 1 回だけ今の姿を聞き、OFF のままなら姿を置き換えない（画面を描き直さない）。
 * ON にすれば 60 秒以内に出てくる（開単頁を開き直さなくてよい）。ON→OFF は長ポーリングの返事ですぐ消える。</p>
 *
 * <p>後端に口が無い（未配布で 404）・権限が無い（403）なら 5 分は聞かない。通信の失敗は 3 秒あけて聞き直し、
 * その間は前の姿を捨てて「つながっていない」扱い（古い値を「↓」で入れさせない）。</p>
 */

interface ScaleState {
  both: ScaleBoth | null;
  /** both を受け取った時刻（epoch ms）。直前の値の残り秒（大秤データ活用 第 1 条）を画面で数えるため */
  receivedAt: number | null;
  set: (both: ScaleBoth | null) => void;
}

export const useScaleStore = create<ScaleState>((set) => ({
  both: null,
  receivedAt: null,
  set: (both) => set({ both, receivedAt: both ? Date.now() : null }),
}));

/** 開関 OFF の間に姿を聞き直す間隔（2.5 10-24：切り替えは開き直さずに効かせる・それ以上は聞かない） */
export const OFF_RECHECK_MS = 60_000;
const RETRY_MS = 3_000;
const MISSING_PAUSE_MS = 5 * 60_000;

let users = 0;
let stop: (() => void) | null = null;

function statusCode(error: unknown): number | undefined {
  const e = error as { status?: number; response?: { status?: number } } | null;
  return e?.response?.status ?? e?.status;
}

/** 秤の姿を読む口。PC は axios（JWT）・外場は X-Field-Key の fetch。first は待たずに今の姿 */
export interface ScaleFeed {
  first(signal: AbortSignal): Promise<ScaleBoth>;
  wait(after: string, signal: AbortSignal): Promise<ScaleBoth>;
}

/** 待ちの輪を 1 本回す。返り値で止める（止めたら姿を null へ） */
export function startScaleLoop(feed: ScaleFeed, set: (both: ScaleBoth | null) => void): () => void {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const sleep = (ms: number) => new Promise<void>((resolve) => { timer = setTimeout(resolve, ms); });
  void (async () => {
    let token: string | null = null;
    let wasOff = false;
    while (!abort.signal.aborted) {
      try {
        const both: ScaleBoth = token == null ? await feed.first(abort.signal) : await feed.wait(token, abort.signal);
        if (abort.signal.aborted) return;
        const off = !scaleLiveOn(both);
        // OFF のままなら前の姿を残す（読数・token が動いても OFF の画面は同じ＝描き直さない）
        if (!(off && wasOff)) set(both);
        wasOff = off;
        if (off) {
          token = null;
          await sleep(OFF_RECHECK_MS);
        } else {
          token = both.token;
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

const pcFeed: ScaleFeed = { first: (signal) => scaleApi.status(signal), wait: (after, signal) => scaleApi.wait(after, signal) };

function useScaleLoop(): void {
  useEffect(() => {
    users += 1;
    if (users === 1) stop = startScaleLoop(pcFeed, (both) => useScaleStore.getState().set(both));
    return () => {
      users -= 1;
      if (users === 0) { stop?.(); stop = null; }
    };
  }, []);
}

/** 秤の姿を使う画面で呼ぶ。返すのは今の姿（取得前・失敗中は null）。読み値が変わるたびに描き直される */
export function useScaleLive(): ScaleBoth | null {
  useScaleLoop();
  return useScaleStore((s) => s.both);
}

/**
 * 開単頁の本体用。待ちの輪は回すが、描き直すのは ON/OFF が変わった時だけ
 * （車が動く間は読み値が毎秒約 3 回変わる。1 万行の SlipForm を巻き込まない）。読み値は ScaleEntryLayer が購読する。
 */
export function useScaleOn(): boolean {
  useScaleLoop();
  return useScaleStore((s) => scaleLiveOn(s.both));
}

/** 外場（画面は 1 枚）。feed が無い（偽の口・古い組み立て）なら秤は無い＝null のまま */
export function useScaleFeed(feed: ScaleFeed | undefined): ScaleBoth | null {
  const [both, setBoth] = useState<ScaleBoth | null>(null);
  useEffect(() => (feed ? startScaleLoop(feed, setBoth) : undefined), [feed]);
  return both;
}
