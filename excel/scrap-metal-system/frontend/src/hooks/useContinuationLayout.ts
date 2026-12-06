import { useEffect, useMemo, useState } from 'react';
import type { SlipTabState } from '../types';
import { fetchContinuationPlan } from '../api/slipContinuation';
import { segmentTotals } from '../stores/useSlipTabStore';
import {
  continuationSegments, dividerRows, needsContinuationPlan, offersAddRow, showsContinuationFooter, submittableRowIndexes, subtotalRows,
  type ContinuationSegment,
} from '../utils/slipContinuation';
import { tabSplitSizes } from '../utils/slipSplit';

export interface ContinuationLayout {
  segments: ContinuationSegment[];
  /** 行番号 → この行の上に引く分隔線の枚目 */
  dividerAt: Map<number, number>;
  /** 行番号 → この行の下に出す小計の枚目 */
  subtotalAt: Map<number, number>;
  /** 各枚の税込合計（1 枚の伝票と同じ計算を枚ごとに） */
  segmentAmounts: number[];
  /** 表の下に「＋ 行を追加」を出すか */
  offersAddRow: boolean;
  /** 表の下の帯（束の合計・＋ 行を追加）を出すか。8 行目が在るときだけ */
  showsFooter: boolean;
}

const SINGLE: ContinuationLayout = { segments: [], dividerAt: new Map(), subtotalAt: new Map(), segmentAmounts: [], offersAddRow: false, showsFooter: false };

/**
 * 開単頁の表を続き伝票の枚へ割る（BOARD #34）。7 行以下なら後端へ問い合わせず 1 枚。
 *
 * <p>⚠️ SlipForm の {@code if (!tab) return null} より<b>前</b>で呼ばれる —— tab は undefined になり得る。</p>
 */
export function useContinuationLayout(tab: SlipTabState | undefined): ContinuationLayout {
  const items = tab?.items;
  const rowCount = items ? submittableRowIndexes(items).length : 0;
  // 拆単中は分け方が切り方（後端の 7 行の切り方は問わない）
  const splitSizes = useMemo(() => tabSplitSizes(tab), [tab]);
  const wanted = !splitSizes && !!items && needsContinuationPlan(items);
  const [plan, setPlan] = useState<{ rows: number; sizes: number[] } | null>(null);

  useEffect(() => {
    if (!wanted) return;
    let alive = true;
    fetchContinuationPlan(rowCount)
      .then(sizes => { if (alive) setPlan({ rows: rowCount, sizes }); })
      // 取れなければ分隔線を出さないだけ（保存側が改めて後端の答えで切る）
      .catch(() => { if (alive) setPlan(null); });
    return () => { alive = false; };
  }, [wanted, rowCount]);

  return useMemo(() => {
    if (!tab || !items) return SINGLE;
    const sizes = splitSizes ?? (wanted && plan?.rows === rowCount ? plan.sizes : null);
    const segments = continuationSegments(items, sizes);
    return {
      segments,
      dividerAt: dividerRows(segments),
      subtotalAt: subtotalRows(segments),
      segmentAmounts: segments.map(s => segmentTotals(tab, s.rowIndexes.map(i => items[i])).totalAmount),
      offersAddRow: offersAddRow(items),
      showsFooter: showsContinuationFooter(items),
    };
  }, [tab, items, wanted, plan, rowCount, splitSizes]);
}
