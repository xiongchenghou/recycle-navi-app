import { useState } from 'react';
import { toast } from 'sonner';
import ConfirmDialog from '../ConfirmDialog';
import { slipApi } from '../../api/slips';
import { getApiErrorMessage } from '../../api/client';
import type { LedgerUnconfirmedSalesPartnerRow } from '../../types';
import {
  canCorrectUnconfirmedSalesPartner,
  describeUnconfirmedSalesPartnerCorrection,
  unconfirmedSalesPartnerBlockedReason,
} from '../../utils/cashLedgerUnconfirmedSalesPartner';
import { formatYen } from '../../utils/money';
import { useI18n } from '../../i18n/useI18n';

export interface LedgerUnconfirmedSalesPartnerListProps {
  rows: readonly LedgerUnconfirmedSalesPartnerRow[];
  loading: boolean;
  error: boolean;
  role: string | null;
  operatorName?: string;
  /** 1 件片付いたら呼ぶ。呼び出し側がこの一覧を取り直す */
  onCorrected: () => void;
}

/**
 * まだ出納帳に届いていない・届いたら {@code LedgerMisfiledList} と同じ形の事故になる
 * 伝票の一覧（2026-08-22）。
 *
 * <p>大王が本番の「印刷済み・日をまたいで未記入」帯で実際に見つけた実例を先出しする窓。
 * `LedgerMisfiledList` とは<b>直し方が違う</b>ので相乗りしない ―― 出納帳から外す手順は無く、
 * 既存の汎用エンドポイント {@code PATCH /slips/{id}/slip-type} で区分を訂正するだけでよい。</p>
 *
 * <p>判断（押せるか・押せない理由・確認文言）はすべて
 * {@code utils/cashLedgerUnconfirmedSalesPartner.ts} の純関数が持つ。ここは並べるだけ。</p>
 */
export function LedgerUnconfirmedSalesPartnerList({
  rows,
  loading,
  error,
  role,
  operatorName,
  onCorrected,
}: LedgerUnconfirmedSalesPartnerListProps) {
  const { t } = useI18n();
  const [target, setTarget] = useState<LedgerUnconfirmedSalesPartnerRow | null>(null);
  const [busy, setBusy] = useState(false);

  if (error) {
    return <div className="text-sm text-content-tertiary py-3 text-center">{t('ledger.list.loadFailed')}</div>;
  }
  if (loading && rows.length === 0) {
    return <div className="text-sm text-content-tertiary py-3 text-center">{t('ledger.list.loading')}</div>;
  }
  if (rows.length === 0) {
    return <div className="text-sm text-content-tertiary py-3 text-center">{t('ledger.list.noUnconfirmed')}</div>;
  }

  const runCorrect = async () => {
    if (!target) return;
    setBusy(true);
    try {
      // ⚠️ 版数を必ず送る。省くと後端は照合をスキップするので、この一覧を開いたあとに
      //    VBA の再同期が金額や取引先を書き換えていた場合、確認ダイアログが古い値を
      //    見せたまま新しい記録を<b>取り消せない形で</b>訂正してしまう。
      await slipApi.correctSlipType(
        target.slipId, 'SALE', target.slipVersion ?? undefined, operatorName);
      toast.success(t('ledger.fix.unconfirmedDone', { no: target.slipNo }));
      setTarget(null);
      onCorrected();
    } catch (e) {
      toast.error(getApiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    // ⚠️ 件数の上限は設けない（隠すと「片付いた」と誤読される）。代わりに高さで畳んで
    //    出納帳の表を画面外へ押し出さないようにする — 全部スクロールで読める
    <div className="space-y-1.5 max-h-72 overflow-y-auto">
      {rows.map((row) => {
        const canAct = canCorrectUnconfirmedSalesPartner(row, role);
        const blocked = unconfirmedSalesPartnerBlockedReason(row, role);
        return (
          <div
            key={row.slipId}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 max-md:min-h-touch rounded-md border border-line"
          >
            <span className="system-caption text-xs font-mono text-content-tertiary shrink-0">No.{row.slipNo}</span>
            <span className="text-sm text-content truncate flex-1">{row.customerName || t('ledger.list.unknownPartner')}</span>
            <span className="system-caption text-xs text-content-tertiary shrink-0 hidden sm:inline">{row.printedAt}</span>
            <span className="system-number text-sm font-semibold text-content tabular-nums shrink-0">{formatYen(row.amount)}</span>
            <span className="system-caption text-[10px] font-semibold accent-amber-bg accent-amber rounded px-1.5 py-0.5 shrink-0">
              {t('ledger.badge.salesPartner')}
            </span>
            <button
              type="button"
              disabled={!canAct}
              title={blocked ? t(blocked) : t('ledger.fix.unconfirmedHint')}
              onClick={() => setTarget(row)}
              className="system-action shrink-0 px-2 max-md:min-h-touch md:py-1 text-xs rounded-md border border-line text-content-secondary hover:bg-surface-hover hover:text-content disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {t('ledger.fix.rowButton')}
            </button>
          </div>
        );
      })}

      <ConfirmDialog
        open={target !== null}
        title={t('ledger.fix.unconfirmedTitle')}
        message={target ? describeUnconfirmedSalesPartnerCorrection(target, t) : ''}
        variant="warning"
        confirmText={busy ? t('ledger.fix.processing') : t('ledger.fix.confirm')}
        cancelText={t('ledger.fix.cancel')}
        onConfirm={runCorrect}
        onCancel={() => setTarget(null)}
      />
    </div>
  );
}
