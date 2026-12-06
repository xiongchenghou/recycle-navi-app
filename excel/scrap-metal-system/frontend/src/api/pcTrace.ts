import type { PcTraceBatch } from '../utils/pcTrace/pcTraceTypes';
import client from './client';

/**
 * 開単軌跡の送出と設定読み出し。
 * 🔴 共有 axios を使わない: 401 で「ログインへ戻す」拦截器が動くと、記録のせいで操作員が飛ばされる。
 *    token の取り方（localStorage['auth_token']）と baseURL は api/client.ts と同じ。
 */
const BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');
const SEND_TIMEOUT_MS = 8000;

function authHeaders(): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  let token: string | null = null;
  try { token = localStorage.getItem('auth_token'); } catch { /* 読めない */ }
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

/** 束を送る。ok でなければ投げる（追跡器が 1 回だけ戻す）。keepalive でない便は 8 秒で諦める */
export async function sendPcTrace(batch: PcTraceBatch, keepalive: boolean): Promise<void> {
  const ctrl = !keepalive && typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), SEND_TIMEOUT_MS) : null;
  try {
    const res = await fetch(`${BASE}/pc-trace/events`, {
      method: 'POST',
      keepalive,
      headers: authHeaders(),
      body: JSON.stringify(batch),
      signal: ctrl?.signal,
    });
    if (!res.ok) throw new Error(`pc-trace ${res.status}`);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** 会社設定の記録スイッチ。失敗は呼び出し側が「開」とみなす */
export async function getPcTraceSettings(): Promise<{ enabled: boolean }> {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), SEND_TIMEOUT_MS) : null;
  try {
    const res = await fetch(`${BASE}/pc-trace/settings`, { headers: authHeaders(), signal: ctrl?.signal });
    if (!res.ok) throw new Error(`pc-trace settings ${res.status}`);
    const body = (await res.json()) as { enabled?: boolean };
    return { enabled: body.enabled !== false };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** 会社設定の管理画面用（共有 axios を使う。追跡器の読み出しとは別物） */
export interface PcTraceSettingsFull {
  enabled: boolean;
  retentionDays: number;
  updatedAt?: string | null;
  updatedBy?: string | null;
}

export async function getPcTraceSettingsFull(): Promise<PcTraceSettingsFull> {
  return (await client.get<PcTraceSettingsFull>('/pc-trace/settings')).data;
}

export async function putPcTraceSettings(body: { enabled: boolean; retentionDays: number }): Promise<PcTraceSettingsFull> {
  return (await client.put<PcTraceSettingsFull>('/pc-trace/settings', body)).data;
}
