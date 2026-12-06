import { useEffect, useState } from 'react';
import type { FieldWorkRef } from '../types';
import { nextFieldLiveDeadline } from '../utils/fieldLiveRows';

/**
 * 外場の「入力中」「変更」の見た目が変わる時刻にだけ描き直すための時計（常時の毎秒更新はしない）。
 * 外場のタブでなければ・変わる予定が無ければ何もしない。
 */
export function useFieldLiveClock(field: FieldWorkRef | undefined): number {
  const [now, setNow] = useState(() => Date.now());
  const deadline = nextFieldLiveDeadline(field, Date.now());
  useEffect(() => {
    setNow(Date.now());
    if (deadline === null) return undefined;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, deadline - Date.now()) + 30);
    return () => clearTimeout(timer);
  }, [deadline, field?.busy, field?.changedCells, field?.overrides]);
  return now;
}
