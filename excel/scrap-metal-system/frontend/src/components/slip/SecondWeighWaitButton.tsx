import { useState } from 'react';
import { toast } from 'sonner';
import { useI18n } from '../../i18n/useI18n';
import type { SlipTabState } from '../../types';
import { currentVisit, nextWaitRound, secondWeighBlocker } from '../../utils/secondWeigh';
import { waitTabForNextWeigh } from '../../utils/slipDraftSave';
import Button from '../ui/Button';

/**
 * 開単頁の「⏸ 第2回待ち」釦（V179・大王 2026-10-24＋D 草稿 v1）。
 *
 * <p>客が 1 回目を量って精算せずに戻るとき、今の明細をサーバーに置く。3 回目以降は番号が自動で上がる。
 * 押せないとき（品名と金額のある行が無い・伝票になった・別の PC へ移った）は灰色で、理由を title に出す。
 * 車号が無くても押せる（全員の一覧からは開ける）が、自動では知らせられないことを言う。</p>
 *
 * <p>🔴 裁定 111: 常に同じ場所・同じ幅で出す（押せないときも消さない）。</p>
 */
export default function SecondWeighWaitButton({ tab }: { tab: SlipTabState }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const blocker = secondWeighBlocker(tab);
  const round = nextWaitRound(tab);
  const reason = blocker === 'NO_ITEM' ? t('secondWeigh.help.noItem')
    : blocker === 'MOVED' ? t('secondWeigh.moved.title')
    : blocker === 'SAVED' ? t('slip.save.lockedReason')
    : !tab.plateNo ? t('secondWeigh.help.noPlate')
    : t('secondWeigh.help.ready');

  const onClick = async () => {
    if (busy || blocker) return;
    // この回に量った行が無い押し直し —— 回数は上がらない（大王 2026-12-05「按客人真来的次数」）ことを言う
    const sameRound = round === currentVisit(tab);
    setBusy(true);
    const res = await waitTabForNextWeigh(tab.id);
    setBusy(false);
    if (!res.ok) { toast.error(res.error); return; }
    const saved = sameRound ? t('secondWeigh.toast.sameRound') : t('secondWeigh.toast.saved');
    toast.success(tab.plateNo ? saved : `${saved}\n${t('secondWeigh.help.noPlate')}`);
  };

  return (
    <Button
      variant="secondary"
      onClick={() => { void onClick(); }}
      disabled={busy || blocker !== null}
      title={reason}
      aria-label={`${t('secondWeigh.button', { n: round })}。${reason}`}
      data-testid="btn-second-weigh"
      className="entry-form__second-weigh whitespace-nowrap px-3 md:px-4 py-2 md:py-2.5 text-sm font-semibold shadow-sm border-amber-500 bg-amber-50 text-amber-900 hover:bg-amber-100 dark:border-amber-300 dark:bg-amber-950 dark:text-amber-100"
    >
      {t('secondWeigh.button', { n: round })}
    </Button>
  );
}
