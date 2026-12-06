import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useI18n } from '../i18n/useI18n';
import { offSlipChargeApi } from '../api/offSlipCharges';
import type { OffSlipChargeLine } from '../types';

/**
 * 履歴・出納帳から印刷確認／記入の弹窗を開く前に、その伝票の別収費用を読む（裁定 138〔仮番〕）。
 * 弹窗は ready になってから出す —— 後から赤い注意枠を挿し込んで釦を押し下げない（裁定 111）。
 * 読めない・{@link WAIT_MS} 待っても返らなければ別収費用なしで開き、一度だけ toast で言う（営業を止めない・
 * 黙って降ろさない）。client に時間切れが無いので、ここで切る。slipId が無い・enabled=false（販売）は読まずに ready。
 */
export const WAIT_MS = 4000;

export function useOffSlipChargesFor(slipId: number | null | undefined, enabled = true): {
  ready: boolean;
  charges: OffSlipChargeLine[] | null;
} {
  const [loaded, setLoaded] = useState<{ id: number; charges: OffSlipChargeLine[] | null } | null>(null);
  const active = !!slipId && enabled;
  const { t } = useI18n();
  const warnText = useRef('');
  warnText.current = t('offSlip.entry.loadFailedOpen');
  useEffect(() => {
    if (!active || !slipId) return;
    let settled = false;
    const giveUp = () => {
      if (settled) return;
      settled = true;
      setLoaded({ id: slipId, charges: null });
      toast.warning(warnText.current, { id: 'off-slip-load-failed' });
    };
    const timer = window.setTimeout(giveUp, WAIT_MS);
    offSlipChargeApi.forSlip(slipId)
      .then((r) => { if (settled) return; settled = true; window.clearTimeout(timer); setLoaded({ id: slipId, charges: r.data ?? [] }); })
      .catch(() => { window.clearTimeout(timer); giveUp(); });
    return () => { settled = true; window.clearTimeout(timer); };
  }, [active, slipId]);
  if (!active) return { ready: true, charges: null };
  return loaded?.id === slipId ? { ready: true, charges: loaded.charges } : { ready: false, charges: null };
}
