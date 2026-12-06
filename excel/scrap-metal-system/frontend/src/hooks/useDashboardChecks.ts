import { useCallback, useEffect, useRef, useState } from 'react';
import { isQuietReadFailure } from '../api/client';
import { marketPriceApi } from '../api/marketPrices';
import { payLaterApi } from '../api/payLater';
import { payableApi } from '../api/payables';
import { paymentApi } from '../api/payments';
import { printTaskApi } from '../api/printTasks';
import { syncHealthApi } from '../api/syncHealth';
import { EMPTY_CHECKS, type DashboardCheckKey, type DashboardCheckValues } from '../utils/dashboardChecks';
import { withTimeout } from '../utils/withTimeout';

/** これ以上待たない（宁可记错也不能挡营业: 首頁の骨架を止めない。時間切れは「確認できませんでした」） */
export const CHECK_TIMEOUT_MS = 5000;
/** 主統計はこれ以上待たない（骨架に出口を作る。集計なので検査より長く待つ・総司令 11-07） */
export const STATS_TIMEOUT_MS = 15000;

const READERS: { [K in DashboardCheckKey]: () => Promise<DashboardCheckValues[K]> } = {
  payable: () => payableApi.getSummary().then(r => r.data),
  receivable: () => paymentApi.receivableSummary().then(r => r.data),
  payLater: () => payLaterApi.summary().then(r => r.data),
  printFailed: () => printTaskApi.countFailed().then(r => r.data?.count ?? 0),
  sync: () => syncHealthApi.getSummary().then(r => r.data),
  alerts: () => marketPriceApi.getUnreadAlerts().then(r => r.data),
};
const ALL_KEYS = Object.keys(READERS) as DashboardCheckKey[];

async function readChecks(keys: DashboardCheckKey[]): Promise<{ values: Partial<DashboardCheckValues>; failed: DashboardCheckKey[] }> {
  const results = await Promise.allSettled(keys.map(k => withTimeout<unknown>(READERS[k](), CHECK_TIMEOUT_MS)));
  const values: Record<string, unknown> = {};
  const failed: DashboardCheckKey[] = [];
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') values[keys[i]] = r.value;
    else if (!isQuietReadFailure(r.reason)) failed.push(keys[i]);
  });
  return { values: values as Partial<DashboardCheckValues>, failed };
}

/**
 * 首頁の横幅の材料を等齐する（稿 E ③）。揃うまで `settled` は偽＝首頁は骨架のまま（半分だけ先に画かない）。
 * 404／403 は黙って「無し」、500・断線・時間切れは `failed` に載せて「確認できませんでした」の 1 行へ。
 * 再確認の結果は `recheck` に置き、横幅へは差し込まない（裁定 111＝下を押し下げない）。頁を離れれば次は普通に画く。
 */
export function useDashboardChecks() {
  const [settled, setSettled] = useState(false);
  const [values, setValues] = useState<DashboardCheckValues>(EMPTY_CHECKS);
  const [failed, setFailed] = useState<DashboardCheckKey[]>([]);
  const [recheck, setRecheck] = useState<{ running: boolean; values: Partial<DashboardCheckValues> | null }>({ running: false, values: null });
  const alive = useRef(true);
  const failedRef = useRef<DashboardCheckKey[]>([]);
  failedRef.current = failed;

  useEffect(() => {
    alive.current = true;
    void readChecks(ALL_KEYS).then(r => {
      if (!alive.current) return;
      setValues({ ...EMPTY_CHECKS, ...r.values });
      setFailed(r.failed);
      setSettled(true);
    });
    return () => { alive.current = false; };
  }, []);

  const runRecheck = useCallback(() => {
    setRecheck(prev => ({ ...prev, running: true }));
    void readChecks(failedRef.current).then(r => {
      if (!alive.current) return;
      setFailed(r.failed);
      setRecheck(prev => ({ running: false, values: { ...prev.values, ...r.values } }));
    });
  }, []);

  const clearAlerts = useCallback(() => setValues(v => ({ ...v, alerts: [] })), []);

  return { settled, values, failed, recheck, runRecheck, clearAlerts };
}
