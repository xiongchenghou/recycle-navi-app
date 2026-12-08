import client from './client';
import { parseDemoStatus } from '../utils/demoMode';

/**
 * 演示套件（DEMO_MODE・2026-12-09）の口。
 *
 * <p>札を出すかの {@code GET /public/demo-status} だけは公開口なので<b>素の fetch</b>（api/metalTrend.ts と同じ理由:
 * 操作員の資格を付けない・401 でログインへ飛ばさない・iPad は操作員の JWT を持たない）。
 * 残りは管理画面・開単頁から呼ぶので共有の axios。本番では後端が 404 を返す。</p>
 */
const BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');

export async function fetchDemoStatus(): Promise<boolean> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8_000);
  try {
    const res = await fetch(`${BASE}/public/demo-status`, {
      method: 'GET', credentials: 'omit', headers: { Accept: 'application/json' }, signal: ctrl.signal,
    });
    if (!res.ok) return false;
    return parseDemoStatus(await res.json());
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export interface DemoResetPreview { slips: number; idDocuments: number; customers: number }

export const demoApi = {
  resetPreview: () => client.get<DemoResetPreview>('/demo/reset/preview').then(r => r.data),
  reset: () => client.post<Record<string, number>>('/demo/reset').then(r => r.data),
  testScan: (sessionId: string, persona?: 'NEW' | 'RETURNING') =>
    client.post<{ intakeId: number; status: string }>('/demo/test-scan', { sessionId, persona }).then(r => r.data),
};
