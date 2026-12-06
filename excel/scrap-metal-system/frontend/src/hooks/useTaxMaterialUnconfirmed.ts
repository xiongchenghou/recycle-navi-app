import { useCallback, useEffect, useRef, useState } from 'react';
import { productApi } from '../api/products';
import { taxMaterialReminderState, type TaxMaterialReminderState } from '../utils/taxMaterialReminder';
import { withTimeout } from '../utils/withTimeout';
import { CHECK_TIMEOUT_MS } from './useDashboardChecks';

export interface TaxMaterialUnconfirmedReminder {
  /** 最初の読み込みが返ったか（失敗も「返った」に数える） */
  settled: boolean;
  count: number | null;
  state: TaxMaterialReminderState;
  reload: () => Promise<void>;
}

/** 未確認の品名数（裁定 207）。頁を開いたときと窓を閉じたときだけ読む（途中で行を出し入れしない）。首頁の骨架を止めないよう、横幅の検査と同じ時間で読めなかった扱いにする */
export function useTaxMaterialUnconfirmed(): TaxMaterialUnconfirmedReminder {
  const [settled, setSettled] = useState(false);
  const [count, setCount] = useState<number | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const request = useRef(0);
  const shownBefore = useRef(false);

  const reload = useCallback(async () => {
    const current = ++request.current;
    try {
      const res = await withTimeout(productApi.getTaxMaterialUnconfirmed(), CHECK_TIMEOUT_MS);
      if (current !== request.current) return;
      setCount(res.data.length);
      setLoadFailed(false);
    } catch {
      if (current !== request.current) return;
      setLoadFailed(true);
    } finally {
      if (current === request.current) setSettled(true);
    }
  }, []);

  useEffect(() => {
    void reload();
    return () => { request.current += 1; };
  }, [reload]);

  const state = taxMaterialReminderState({ count, loadFailed, shownBefore: shownBefore.current });
  if (state !== 'hidden') shownBefore.current = true;
  return { settled, count, state, reload };
}
