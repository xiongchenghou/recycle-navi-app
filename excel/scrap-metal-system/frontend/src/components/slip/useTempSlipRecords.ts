import { useCallback, useEffect, useRef, useState } from 'react';
import { tempSlipApi } from '../../api/tempSlips';
import type { TempSlipView } from '../../api/tempSlips';
import { mergeTempRecords } from '../../utils/tempSlip';

/**
 * 仮一時記録（未転記＋転記済み）の一覧を読む。作廃は出さない。
 *
 * <p>後端の一覧は状態を 1 つ指定して引くので、2 本（ISSUED・CONVERTED）を並べて取り、新しい順に混ぜる
 * （{@link mergeTempRecords}）。{@code enabled} が立つたびに取り直す（弾窓を開いた瞬間の最新）。
 * 古い応答が新しい応答を上書きしないよう、世代番号で捨てる。</p>
 */
export function useTempSlipRecords(enabled: boolean) {
  const [rows, setRows] = useState<TempSlipView[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const generation = useRef(0);

  const reload = useCallback(async () => {
    const mine = ++generation.current;
    setLoading(true);
    setFailed(false);
    try {
      const [pending, converted] = await Promise.all([
        tempSlipApi.list('ISSUED', 1, 50),
        tempSlipApi.list('CONVERTED', 1, 50),
      ]);
      if (mine !== generation.current) return;
      setRows(mergeTempRecords(pending.data.items ?? [], converted.data.items ?? []));
    } catch {
      if (mine !== generation.current) return;
      setFailed(true);
    } finally {
      if (mine === generation.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (enabled) void reload();
  }, [enabled, reload]);

  return { rows, loading, failed, reload };
}
