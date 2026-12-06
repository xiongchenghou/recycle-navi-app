import Modal from '../ui/Modal';
import { useLayer } from '../../hooks/useLayer';
import { useI18n } from '../../i18n/useI18n';
import type { TempSlipView } from '../../api/tempSlips';
import { formatTempDateTime } from '../../utils/tempSlip';

export const TEMP_CONTINUE_GUARD_LAYER = 'temp-slip-continue-guard';

/**
 * 「正式開単へ続ける」を押したとき、<b>この PC が前にもその仮記録から開いたことがある</b>なら、先にこれで止める
 * （同じ称重から正式伝票が 2 枚できるのを防ぐ・大王 2026-10-06 裁定）。初めて開くときは出ない。
 *
 * <p>出口は 3 つ: やめる／伝票 № で転記済みにする（作ってあった場合）／まだ作っていない・開く（本当に未作成の場合）。
 * 覚えは localStorage だけなので、別の PC・データ消去では出ない（{@code utils/tempSlipOpened.ts}）——
 * だから転記済みにする入口は覚えと無関係に未転記の全行に出してある。</p>
 */
export default function TempSlipContinueGuard({
  temp, openedAt, onCancel, onLink, onOpen,
}: {
  temp: TempSlipView;
  openedAt: string;
  onCancel: () => void;
  onLink: () => void;
  onOpen: () => void;
}) {
  const { t } = useI18n();
  useLayer(TEMP_CONTINUE_GUARD_LAYER, true);
  const time = formatTempDateTime(openedAt);
  return (
    <Modal title={t('tempSlip.guard.title')} onClose={onCancel} maxWidth="max-w-xl" mobileFull>
      <div className="p-5 space-y-3" data-testid="temp-slip-continue-guard">
        <p className="text-sm font-bold text-content">{t('tempSlip.guard.question', { label: temp.tempNoLabel })}</p>
        <p className="text-sm text-content-secondary">{t('tempSlip.guard.body', { time })}</p>
        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <button
            type="button"
            data-testid="temp-guard-cancel"
            onClick={onCancel}
            className="rounded-md border border-line px-4 py-2 text-sm font-semibold text-content max-md:min-h-touch"
          >
            {t('tempSlip.guard.cancel')}
          </button>
          <button
            type="button"
            data-testid="temp-guard-link"
            onClick={onLink}
            className="rounded-md border border-orange-400 px-4 py-2 text-sm font-semibold text-orange-800 dark:text-orange-300 max-md:min-h-touch"
          >
            {t('tempSlip.guard.link')}
          </button>
          <button
            type="button"
            data-testid="temp-guard-open"
            onClick={onOpen}
            className="rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white max-md:min-h-touch"
          >
            {t('tempSlip.guard.open')}
          </button>
        </div>
      </div>
    </Modal>
  );
}
