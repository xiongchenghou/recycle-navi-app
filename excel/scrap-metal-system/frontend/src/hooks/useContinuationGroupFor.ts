import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useI18n } from '../i18n/useI18n';
import { fetchContinuationGroup, type ContinuationGroup } from '../api/slipContinuation';

/**
 * 出納帳の未記入一覧・後日払いの支払から弹窗を開く前に、その伝票の続き伝票の束を読む（裁定 73: 印紙代は束の合計で判定）。
 * 弹窗は ready になってから出す —— 渡す額を後から書き換えない（裁定 111）。
 * 読めない・{@link WAIT_MS} 待っても返らなければこの 1 枚だけで開き、一度だけ toast で言う
 * （支払を止めない・黙って降ろさない）。client に時間切れが無いので、ここで切る。slipId が無ければ何もしない。
 * fetchGroup は読み方の差し替え（後日払いは拆単の束も読む）。モジュール直下の関数を渡すこと。
 */
export const WAIT_MS = 4000;

export function useContinuationGroupFor(
  slipId: number | null | undefined,
  fetchGroup: (slipId: number) => Promise<ContinuationGroup> = fetchContinuationGroup,
): {
  ready: boolean;
  group: ContinuationGroup | null;
} {
  const [loaded, setLoaded] = useState<{ id: number; group: ContinuationGroup | null } | null>(null);
  const { t } = useI18n();
  const warnText = useRef('');
  warnText.current = t('continuation.groupLoadFailedOpen');
  useEffect(() => {
    if (!slipId) return;
    let settled = false;
    const giveUp = () => {
      if (settled) return;
      settled = true;
      setLoaded({ id: slipId, group: null });
      toast.warning(warnText.current, { id: 'continuation-group-load-failed' });
    };
    const timer = setTimeout(giveUp, WAIT_MS);
    fetchGroup(slipId)
      .then((group) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        setLoaded({ id: slipId, group });
      })
      .catch(() => {
        clearTimeout(timer);
        giveUp();
      });
    return () => {
      settled = true;
      clearTimeout(timer);
    };
  }, [slipId, fetchGroup]);
  const ready = !!slipId && loaded?.id === slipId;
  return { ready, group: ready ? loaded!.group : null };
}
