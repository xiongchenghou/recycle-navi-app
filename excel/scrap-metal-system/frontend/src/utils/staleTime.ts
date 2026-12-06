const CLOCK = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit', hour12: false });

/** 「表示は 10:42 のものです」の時刻。端末の時区に関わらず日本時間で言う */
export function jstClock(at: Date): string {
  return CLOCK.format(at);
}
