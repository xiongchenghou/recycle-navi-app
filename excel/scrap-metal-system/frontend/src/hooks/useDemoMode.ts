import { useEffect, useState } from 'react';
import { fetchDemoStatus } from '../api/demo';

/**
 * デモ環境か（公開口を 1 回だけ聞き、頁の間で共有する）。答えが来るまでは false＝本番と同じ姿。
 * デモか否かは起動時に決まって途中で変わらないので、聞き直さない。
 */
let cached: boolean | null = null;
let inflight: Promise<boolean> | null = null;
const listeners = new Set<(v: boolean) => void>();

function load(): Promise<boolean> {
  if (!inflight) {
    inflight = fetchDemoStatus().then(v => {
      cached = v;
      listeners.forEach(l => l(v));
      return v;
    });
  }
  return inflight;
}

export function useDemoMode(): boolean {
  const [demo, setDemo] = useState<boolean>(cached ?? false);
  useEffect(() => {
    if (cached != null) { setDemo(cached); return; }
    listeners.add(setDemo);
    void load();
    return () => { listeners.delete(setDemo); };
  }, []);
  return demo;
}

/**
 * {@link useDemoMode} と同じだが、答えが来るまで null を返す（「まだ分からない」と「本番」を分けたい所用）。
 * PinGate が使う —— false で始めると、デモでも一瞬 /set-pin へ送ってしまう。
 */
export function useDemoModeKnown(): boolean | null {
  const [demo, setDemo] = useState<boolean | null>(cached);
  useEffect(() => {
    if (cached != null) { setDemo(cached); return; }
    listeners.add(setDemo);
    void load();
    return () => { listeners.delete(setDemo); };
  }, []);
  return demo;
}

/** テスト専用 */
export function resetDemoModeCacheForTest(): void {
  cached = null; inflight = null; listeners.clear();
}
