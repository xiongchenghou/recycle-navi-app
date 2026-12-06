import { counterAgentClient, getCounterCredential } from './counterAgent';
import type { UxBatch } from '../utils/counterUxTracker';

/**
 * OCR 平板の使用統計（V159・大王 2026-10-18）。端末は設備資格の通路で書くだけ。
 * 管理者の看板は {@code GET /counter/ux-stats}（ADMIN）で読む。
 */
export interface UxAccepted { accepted: number; dropped: number }

const PATH = '/counter-agent/ux-events';

/**
 * 束を送る。🔴 呼び出し側（追跡器）が失敗を握りつぶす。ここは投げてよい。
 * `keepalive`＝画面が隠れる直前の最後の便。axios は keepalive を持たないので fetch で同じ資格だけを付ける
 * （JWT は付けない・401 で画面を動かさない —— `counterAgentClient` を使う理由と同じ）。
 */
export async function sendUxEvents(batch: UxBatch, keepalive = false): Promise<void> {
  const key = getCounterCredential();
  if (!key) return;   // 未登録の端末は送らない（捨てる）
  if (keepalive && typeof fetch === 'function') {
    const base = String(counterAgentClient.defaults.baseURL ?? '/api').replace(/\/$/, '');
    const res = await fetch(`${base}${PATH}`, {
      method: 'POST', keepalive: true, credentials: 'omit',
      headers: { 'Content-Type': 'application/json', 'X-Counter-Key': key },
      body: JSON.stringify(batch),
    });
    // fetch は 4xx/5xx でも投げない。投げないと追跡器が「送れた」と見て束を捨てる（#930 審査）
    if (!res.ok) throw new Error(`ux-events ${res.status}`);
    return;
  }
  await counterAgentClient.post<UxAccepted>(PATH, batch, { timeout: 10_000 });
}
