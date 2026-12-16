import { useCallback, useEffect, useState } from 'react';
import { honninSearchApi } from '../api/honninSearch';
import type { HonninTotals } from '../utils/honninTotals';

/**
 * 見ている伝票の合計を取り寄せる。頼む伝票が変わったら前の答えは捨てる ——
 * 🔴 受け取った合計は「どの伝票の分か」と組で持ち、今の伝票の物でなければ出さない（前の人の合計を次の人の名前の下に出さない）。
 */
export function useHonninTotals(ids: readonly number[]): { totals: HonninTotals | null; failed: boolean; retry: () => void } {
  const key = ids.join(',');
  const [got, setGot] = useState<{ key: string; totals: HonninTotals | null } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (key === '') return;
    let current = true;
    honninSearchApi.totals(key.split(',').map(Number))
      .then(res => { if (current) setGot({ key, totals: res.data }); })
      .catch(() => { if (current) setGot({ key, totals: null }); });
    return () => { current = false; setGot(null); };
  }, [key, attempt]);

  const now = got?.key === key ? got : null;
  return { totals: now?.totals ?? null, failed: now !== null && now.totals === null, retry: useCallback(() => setAttempt(n => n + 1), []) };
}
