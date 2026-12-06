import { useState, useCallback, useRef } from 'react';
import { useEnterToConfirm } from '../hooks/useEnterToConfirm';
import { slipApi } from '../api/slips';
import { toast } from 'sonner';
import { getApiErrorMessage } from '../api/client';
import { confirmsSaleRecordState } from '../utils/slipTabState';
import { Button, Modal } from './ui';
import { useI18n } from '../i18n/useI18n';

interface Props {
  slipId: number;
  slipNo: number | null;
  /** 続き伝票（BOARD #34）の束。2 枚以上なら 1 回押せば<b>全部を順に</b>計上する（0 の 09-26 指示: 1 枚ずつ全部） */
  group?: { id: number; no: number | null }[];
  onClose: () => void;
  /** 計上が成立した（CREATED / ALREADY_CONFIRMED）枚ごとに呼ばれる。version は楽観ロック同期用 */
  onConfirmed?: (res: { status: string; version?: number }, slipId: number) => void;
  /** true: 本標签の内容区だけを覆う（開単画面）。既定は画面全体（取引履歴） */
  scoped?: boolean;
}

/**
 * 売鉄記録への計上確認。LedgerConfirmDialog（出納帳へ記入）の鏡像。
 *
 * <p>出納帳記入には確認ダイアログがあるのに、売鉄計上は印刷確認の直後に
 * 無言で実行されていた — 同じ「帳簿に載せる」操作なのに確認の強度が
 * 非対称だった（大王の裁定 2026-09-01: 対称にする）。計上した瞬間に
 * 売掛金（買主への請求・回収の対象）も発生するので、黙って通してよい
 * 操作ではない。</p>
 *
 * <p>confirm-sale は業務失敗も 200 で返す（status を見る）。CREATED 以外の
 * 業務失敗は message をそのまま出す — SlipForm/取引履歴の既存の流儀と同じ。</p>
 */
export default function SaleRecordConfirmDialog({ slipId, slipNo, group, onClose, onConfirmed, scoped }: Props) {
  const { t } = useI18n();
  const [confirming, setConfirming] = useState(false);

  const handleConfirm = useCallback(async () => {
    if (confirming) return;
    setConfirming(true);
    const targets = group && group.length > 1 ? group : [{ id: slipId, no: slipNo }];
    for (const target of targets) {
      try {
        const res = await slipApi.confirmSaleRecord(target.id);
        const status = res.data?.status;
        if (confirmsSaleRecordState(status)) {
          if (status === 'CREATED') {
            toast.success(t('saleRecordConfirm.toast.recorded', { no: target.no || target.id }));
          } else {
            toast.info(res.data?.message ?? t('saleRecordConfirm.toast.alreadyRecorded', { no: target.no || target.id }));
          }
          onConfirmed?.({ status: status as string, version: res.data?.version }, target.id);
        } else {
          // 🔴 束の途中で止まったら残りは計上しない（どこまで入ったかは上の通知で分かる）
          toast.warning(res.data?.message ?? t('saleRecordConfirm.toast.notRecorded', { no: target.no || target.id }));
          break;
        }
      } catch (err) {
        toast.error(getApiErrorMessage(err, t('saleRecordConfirm.error.record')));
        break;
      }
    }
    onClose();
  }, [slipId, slipNo, group, onClose, onConfirmed, confirming, t]);
  const isGroup = !!group && group.length > 1;

  // Enter で確定（開いたら主ボタンへ焦点・開く前の Enter／リピート／処理中は拾わない）
  const primaryRef = useRef<HTMLButtonElement>(null);
  useEnterToConfirm({ onConfirm: handleConfirm, busy: confirming, primaryRef });

  const handleSkip = useCallback(() => {
    if (confirming) return;
    onClose();
  }, [confirming, onClose]);

  return (
    <Modal
      title={t('saleRecordConfirm.action')}
      ariaLabel={t('saleRecordConfirm.action')}
      maxWidth="max-w-xl"
      mobileFull
      scoped={scoped}
      onClose={handleSkip}
    >
      <div className="space-y-4 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] md:p-6">
        <div className="rounded-xl border border-line bg-surface-alt p-4">
          <p className="text-lg font-bold text-content">
            {isGroup
              ? t('saleRecordConfirm.promptGroup', { nos: group!.map(g => g.no ?? g.id).join('・'), count: group!.length })
              : t('saleRecordConfirm.prompt', { no: slipNo || slipId })}
          </p>
          <p className="mt-2 text-sm leading-relaxed text-content-secondary">
            {t('saleRecordConfirm.explanation')}
          </p>
        </div>

        <div className="rounded-xl border accent-amber-border accent-amber-bg p-4 text-sm leading-relaxed accent-amber">
          {t('saleRecordConfirm.receivableHint')}
        </div>

        <div className="grid grid-cols-[minmax(96px,.45fr)_minmax(0,1fr)] gap-2">
          <Button variant="secondary" className="min-h-12" disabled={confirming} onClick={handleSkip}>
            {t('saleRecordConfirm.skip')}
          </Button>
          <Button className="min-h-12 font-bold" disabled={confirming} ref={primaryRef} onClick={() => void handleConfirm()}>
            {confirming ? t('saleRecordConfirm.recording') : t('saleRecordConfirm.action')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
