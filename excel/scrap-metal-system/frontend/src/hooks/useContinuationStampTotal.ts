import { useEffect, useState } from 'react';
import { fetchContinuationGroup } from '../api/slipContinuation';
import { stampBasisTotal } from '../utils/slipContinuation';

/**
 * 取引履歴で 1 枚を開いたとき、印紙代の判断に使う額（{@link stampBasisTotal}）。
 *
 * <p>続き伝票の束なら後端の束の合計（{@code groupTotal}）を引いて返す。引けるまで・引けなかったときは
 * その伝票の額 —— 案内が遅れて出ることはあっても、画面が止まることはない。</p>
 */
export function useContinuationStampTotal(
  slip: { id: number; totalAmount?: number | null } | null | undefined,
): number | null {
  const slipId = slip?.id ?? null;
  const [group, setGroup] = useState<{ slipId: number; amounts: number[] } | null>(null);

  useEffect(() => {
    if (slipId == null) return;
    let alive = true;
    fetchContinuationGroup(slipId)
      .then(g => { if (alive) setGroup({ slipId, amounts: g.slips.map(s => s.totalAmount) }); })
      .catch(() => { if (alive) setGroup(null); });
    return () => { alive = false; };
  }, [slipId]);

  const amounts = group && group.slipId === slipId ? group.amounts : null;
  return stampBasisTotal(slip?.totalAmount, amounts);
}
