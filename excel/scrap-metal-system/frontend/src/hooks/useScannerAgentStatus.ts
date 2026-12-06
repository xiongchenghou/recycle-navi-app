import { useEffect, useState } from 'react';
import { scannerAgentApi, type ScannerAgentStatus } from '../api/idDocuments';

/**
 * 事務所の代理（複合機の面倒を見る常駐プロセス）の生存。<b>アプリ全体で 1 本</b>。
 *
 * <h2>なぜ共有するのか</h2>
 *
 * <p>第 2 便 2-B で弾窓が無くなり、生存を取っていた「開いた瞬間」という事象が消えた。
 * かといって伝票のタブごとに取りに行くと、タブを 8 枚開いている日は
 * <b>同じ問いを 8 回投げる</b>。だからモジュール変数 1 つで共有し、
 * 60 秒より新しければ問い合わせない。</p>
 *
 * <p><b>これが要る理由</b>: 代理が居ない日、{@code resolveIdDocumentActions} は
 * 一键を「複合機でスキャン」から<b>「ファイルを選ぶ」へ繰り上げる</b>。
 * 生存を知らないとその判断が永久に働かず、押す → 409 → どうすればいいか分からない、
 * の往復が毎回足される（計画 §5.4 が縮めようとしている当の待ち時間）。</p>
 *
 * <p>⚠️ 取れなくても画面は止めない。{@code null} は「分からない」であって
 * 「居ない」ではない —— {@code resolveScannerAvailability} が `unknown` へ倒し、
 * 一键は従来どおりスキャンのままになる（押せば後端が理由つきで断る）。</p>
 */
const FRESH_MS = 60_000;

let cache: { at: number; data: ScannerAgentStatus | null } | null = null;
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function notify() {
  for (const fn of listeners) fn();
}

/** テスト用。モジュール変数を跨いで持ち越さない */
export function __resetScannerAgentStatusCache(): void {
  cache = null;
  inflight = null;
}

function refresh(): Promise<void> {
  // 二重に投げない。8 タブが同時にマウントしても問い合わせは 1 回
  if (inflight) return inflight;
  inflight = scannerAgentApi
    .status()
    .then((res) => {
      cache = { at: Date.now(), data: res.data ?? null };
    })
    .catch(() => {
      // 取れないことは「居ない」ではない。分からないまま置く
      cache = { at: Date.now(), data: null };
    })
    .finally(() => {
      inflight = null;
      notify();
    });
  return inflight;
}

export function useScannerAgentStatus(): ScannerAgentStatus | null {
  const [, force] = useState(0);

  useEffect(() => {
    const listener = () => force((n) => n + 1);
    listeners.add(listener);
    if (cache == null || Date.now() - cache.at > FRESH_MS) void refresh();
    return () => {
      listeners.delete(listener);
    };
  }, []);

  return cache?.data ?? null;
}
