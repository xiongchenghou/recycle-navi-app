import { useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { loadSlipGroupForEdit } from '../api/slipContinuation';
import { getApiErrorMessage } from '../api/client';
import { resolveHistorySlipIdentity } from '../utils/historySlipIdentity';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useI18n } from '../i18n/useI18n';

/**
 * 伝票を開単画面のタブで開き直す（取引履歴の「編集」と同じ手順）。保存したら**元の画面へ戻る**よう
 * returnTo に今の URL を持たせる — 無いと、直した人が開単に取り残され、一覧は直す前の行のまま動かない。
 */
export function useOpenSlipForEdit() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const addTabFromSlip = useSlipTabStore((s) => s.addTabFromSlip);

  return useCallback(async (slipId: number, slipNo: number) => {
    try {
      const { first, continuation } = await loadSlipGroupForEdit(slipId);
      // 編集は当時の控えのまま（取引履歴と同じ。主档の現在値で書き換えない）
      const identity = await resolveHistorySlipIdentity(first, null);
      first.plateRegion = identity.plateRegion;
      first.plateClass = identity.plateClass;
      first.plateKana = identity.plateKana;
      const result = addTabFromSlip(first, {
        returnTo: `${location.pathname}${location.search}`,
        ...(continuation.length > 0 ? { continuation } : {}),
      });
      if (result === 'switched-dirty') toast.warning(t('history.toast.openDirty', { no: slipNo }), { duration: 4000 });
      else if (result === 'switched') toast.info(t('history.toast.alreadyOpen', { no: slipNo }));
      navigate('/new-slip');
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('history.error.slipData')));
    }
  }, [addTabFromSlip, location.pathname, location.search, navigate, t]);
}
