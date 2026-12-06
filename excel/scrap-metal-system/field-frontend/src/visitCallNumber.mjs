// Local demonstration only. Production allocation requires a shared atomic backend.
export function japanDate(now = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export const callLabel = visit => visit ? `来場 ${visit.callNumber} 番 · ${visit.callDate}` : '来場番号は作成時に発行';

export function reserveCallNumber(visits, storage, now = new Date()) {
  const callDate = japanDate(now);
  const key = `bubble-call-sequence:${callDate}`;
  const stored = storage.getItem(key);
  if (stored !== null && !/^\d+$/.test(stored)) throw new Error('来場番号の保存値を確認してください。');
  const last = Math.max(Number(stored || 0), ...visits.filter(v => v.callDate === callDate).map(v => v.callNumber), 0);
  const callNumber = last + 1;
  if (!Number.isSafeInteger(callNumber)) throw new Error('来場番号を発行できません。');
  storage.setItem(key, String(callNumber));
  return { callDate, callNumber };
}
