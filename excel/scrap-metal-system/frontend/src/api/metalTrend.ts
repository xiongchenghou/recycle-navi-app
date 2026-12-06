import { parseTrend, type TrendData } from '../utils/metalTrend';

/**
 * お客様に見せる「相場のうごき」頁の材料（公開口 GET /public/metal-trend）。
 *
 * <p>🔴 共有の axios（api/client.ts）を<b>使わない</b>。あちらは操作員のトークンを付け、401 でログイン画面へ送る ——
 * 客の端末で開く頁には資格が無いのが普通で、店の端末で開いたときも操作員の資格を公開口へ送る理由が無い。
 * だから素の fetch で、Cookie も Authorization も付けない。</p>
 */
const BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');

const TIMEOUT_MS = 12_000;

export async function fetchMetalTrend(outer?: AbortSignal): Promise<TrendData> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  const onOuterAbort = () => ctrl.abort();
  outer?.addEventListener('abort', onOuterAbort);
  try {
    const res = await fetch(`${BASE}/public/metal-trend`, {
      method: 'GET',
      credentials: 'omit',
      headers: { Accept: 'application/json' },
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`metal-trend ${res.status}`);
    return parseTrend(await res.json());
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener('abort', onOuterAbort);
  }
}
