import { useCallback, useEffect, useRef, useState } from 'react';
import { MAX_TENDENCY_BUYERS, saleDeductionTendencyApi, type BuyerDeductionTendency } from '../api/saleDeductionTendency';
import type { BuyerTendencyLoad } from '../utils/saleDeductionTendency';

/**
 * 売鉄 G「買主の引き方」（裁定 282〔仮番〕）の買主の札の下 2 行を、札に並んでいる買主ぶんまとめて読む。
 * 顔ぶれが変わって読み直す間は前の札を見せたまま（空に戻さない・111）。遅れて返った古い応答は捨てる。
 * 後端の上限（{@link MAX_TENDENCY_BUYERS}）を超える買主は分けて読み、1 つにまとめる（黙って切り捨てない）。
 *
 * @param customerIds 札の買主。null なら読まない（札を出していない）
 * @param before      この日より前だけを数える（画面は JST の明日）
 */
export function useBuyerDeductionTendency(customerIds: number[] | null, before: string): { load: BuyerTendencyLoad | null; retry: () => void } {
  const ids = customerIds == null ? null : [...new Set(customerIds)].sort((a, b) => a - b);
  const key = ids == null ? null : `${ids.join(',')}|${before}`;
  const [state, setState] = useState<{ key: string; load: BuyerTendencyLoad } | null>(null);
  const [nonce, setNonce] = useState(0);
  const seq = useRef(0);
  const idsRef = useRef(ids); idsRef.current = ids;

  useEffect(() => {
    const cur = idsRef.current;
    if (key == null || cur == null) { setState(null); return; }
    if (cur.length === 0) { setState({ key, load: { status: 'ok', data: [] } }); return; }
    const my = ++seq.current;
    setState(prev => (prev && prev.load.status === 'ok' ? prev : { key, load: { status: 'loading' } }));
    const chunks: number[][] = [];
    for (let i = 0; i < cur.length; i += MAX_TENDENCY_BUYERS) chunks.push(cur.slice(i, i + MAX_TENDENCY_BUYERS));
    Promise.all(chunks.map(c => saleDeductionTendencyApi.buyers(c, before)))
      .then(res => { if (my === seq.current) setState({ key, load: { status: 'ok', data: res.flatMap(r => r.data as BuyerDeductionTendency[]) } }); })
      .catch(() => { if (my === seq.current) setState({ key, load: { status: 'error' } }); });
  }, [key, before, nonce]);

  // 札を閉じた後に返った応答も捨てる
  useEffect(() => () => { seq.current += 1; }, []);

  const retry = useCallback(() => setNonce(v => v + 1), []);
  // 顔ぶれが変わった直後（effect の前）も、前の ok は見せたまま。前が無ければ読み込み中
  const load = key == null ? null : state?.load.status === 'ok' || state?.key === key ? state!.load : { status: 'loading' as const };
  return { load, retry };
}
