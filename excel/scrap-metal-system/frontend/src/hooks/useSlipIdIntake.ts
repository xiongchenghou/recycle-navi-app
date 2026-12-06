import { useEffect, useState } from 'react';
import { slipApi } from '../api/slips';

/**
 * 伝票が法定台帳に凍結した証件（表）の写しの預かり id（大王 2026-09-27 草稿 push-details ④）。
 *
 * <p>写しは受付を伝票へ結んだ時に凍結されるので、保存の直後はまだ無いことがある ——
 * {@code refreshKey}（伝票の状態・受付）が変われば取り直す。画像そのものは {@code useCounterIdThumb} が
 * 預かり id で取って頁の中で覚える（受付条と同じ鍵なので、同じ写しは 1 回だけ取る・閲覧の監査も 1 回）。</p>
 * <p>取れない・無いときは null（小図が出ないだけで画面は壊さない）。別の伝票の答えは返さない。</p>
 */
export function useSlipIdIntake(slipId: number | null | undefined, refreshKey: string): number | null {
  const [state, setState] = useState<{ slipId: number; intakeId: number | null } | null>(null);
  useEffect(() => {
    if (slipId == null) return;
    let current = true;
    // 同期で投げても（呼べない等）画面を壊さない —— 小図が出ないだけ
    Promise.resolve().then(() => slipApi.idIntake(slipId))
      .then((res) => {
        const body = res.data;
        const intakeId = res.status === 200 && body && typeof body === 'object' && typeof body.intakeId === 'number'
          ? body.intakeId : null;
        if (current) setState({ slipId, intakeId });
      })
      .catch(() => { if (current) setState({ slipId, intakeId: null }); });
    return () => { current = false; };
  }, [slipId, refreshKey]);
  if (slipId == null) return null;
  return state && state.slipId === slipId ? state.intakeId : null;
}
