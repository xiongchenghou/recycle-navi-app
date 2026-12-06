/**
 * ② 途中の出し入れの「別の画面が先に動かした」時刻（#974 Codex P2）。
 * 格子と流水の作りは草稿 v3 で記録へ替わり utils/replenishRecord.ts へ移った（格子は見るだけ）。
 */
import type { ReplenishToday } from '../types/cashDaily';

/** 時刻を比べられる形へ（後端は ISO・見本は HH:MM だけ。HH:MM はその日の日付を付ける） */
function comparable(time: string, date: string): string {
  return time.includes('T') ? time : `${date}T${time}`;
}

/**
 * 別の画面が先に直していたときの時刻＝その日の ② が最後に動いた時刻。足した行の時刻だけでなく、
 * 行の訂正（history[].at）と取消（cancelled[].cancelledAt）も数える —— 開単頁の取消が原因のとき、
 * 消えた行は rows に居ないので、行の時刻だけ見ると関係の無い古い時刻か「—」を出してしまう。無ければ null
 */
export function latestChangeTime(
  today: Pick<ReplenishToday, 'date' | 'rows' | 'cancelled'>,
): string | null {
  const times: string[] = [];
  for (const r of today.rows) {
    if (r.time) times.push(r.time);
    for (const h of r.history ?? []) if (h.at) times.push(h.at);
  }
  for (const c of today.cancelled ?? []) if (c.cancelledAt) times.push(c.cancelledAt);
  let best: string | null = null;
  for (const t of times) {
    if (best === null || comparable(t, today.date) > comparable(best, today.date)) best = t;
  }
  return best;
}
