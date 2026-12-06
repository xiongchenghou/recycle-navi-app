import { useCallback, useEffect, useRef, useState } from 'react';
import { saleDeductionTendencyApi, type DeductionTendencyQuery } from '../api/saleDeductionTendency';
import type { TendencyLoad } from '../utils/saleDeductionTendency';

/**
 * 売鉄 G「買主の引き方」（裁定 282〔仮番〕）を開いている引き出しの組（日 × 買主）について読む。
 * 品名を足した・直しただけなら前の数字を見せたまま読み直す（席は変えない・111）。買主か日が変われば読み直しの間は空。
 * 遅れて返った古い応答は捨てる。読めなければ error（画面は「読めませんでした」＋「もう一度読む」）。
 */
export function useDeductionTendency(q: DeductionTendencyQuery | null): { load: TendencyLoad | null; retry: () => void } {
  const baseKey = q == null ? null : `${q.customerId ?? `n:${q.buyer}`}|${q.before}`;
  const productsKey = q == null ? '' : JSON.stringify(q.products);
  const [state, setState] = useState<{ base: string; load: TendencyLoad } | null>(null);
  const [nonce, setNonce] = useState(0);
  const seq = useRef(0);
  const qRef = useRef(q); qRef.current = q;

  useEffect(() => {
    const cur = qRef.current;
    if (baseKey == null || cur == null) { setState(null); return; }
    if (cur.products.length === 0) { setState({ base: baseKey, load: { status: 'ok', data: { buyerKnown: true, products: [], excelRows: 0, systemRows: 0 } } }); return; }
    const my = ++seq.current;
    setState(prev => (prev && prev.base === baseKey && prev.load.status === 'ok' ? prev : { base: baseKey, load: { status: 'loading' } }));
    saleDeductionTendencyApi.get(cur)
      .then(res => { if (my === seq.current) setState({ base: baseKey, load: { status: 'ok', data: res.data } }); })
      .catch(() => { if (my === seq.current) setState({ base: baseKey, load: { status: 'error' } }); });
  }, [baseKey, productsKey, nonce]);

  // 引き出しを閉じた後に返った応答も捨てる
  useEffect(() => () => { seq.current += 1; }, []);

  const retry = useCallback(() => setNonce(v => v + 1), []);
  const load = state != null && state.base === baseKey ? state.load : (baseKey == null ? null : { status: 'loading' as const });
  return { load, retry };
}
