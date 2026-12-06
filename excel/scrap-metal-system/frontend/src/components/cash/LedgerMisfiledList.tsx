import { useState } from 'react';
import { toast } from 'sonner';
import ConfirmDialog from '../ConfirmDialog';
import { slipApi } from '../../api/slips';
import { getApiErrorMessage } from '../../api/client';
import type { LedgerMisfiledRow } from '../../types';
import {
  canRepairMisfiled,
  describeMisfiledRepair,
  misfiledBlockedReason,
  misfiledFace,
} from '../../utils/cashLedgerMisfiled';
import { formatYen } from '../../utils/money';
import { useI18n } from '../../i18n/useI18n';

export interface LedgerMisfiledListProps {
  rows: readonly LedgerMisfiledRow[];
  loading: boolean;
  error: boolean;
  role: string | null;
  operatorName?: string;
  /** 1 件片付いたら呼ぶ。呼び出し側が出納帳と要確認を取り直す */
  onRepaired: () => void;
}

/**
 * 「出納帳に居てはいけない/居るのが怪しい」行の一覧（2026-08-22）。
 *
 * <p>出納帳の一覧・理論残高・統計区は仕入だけを見るようになった。おかげで金額はその瞬間から
 * 正しくなるが、行そのものは残る（{@code uk_ledger_slip}・在庫入庫・買掛金つき）。
 * <b>数えずに隠すのは元のバグより悪い</b>ので、外した行はここへ出す。</p>
 *
 * <p>判断（どちらの理由か・押せるか・押せない理由）はすべて
 * {@code utils/cashLedgerMisfiled.ts} の純関数が持つ。ここは並べるだけ。</p>
 */
export function LedgerMisfiledList({ rows, loading, error, role, operatorName, onRepaired }: LedgerMisfiledListProps) {
  const { t } = useI18n();
  const [target, setTarget] = useState<LedgerMisfiledRow | null>(null);
  const [busy, setBusy] = useState(false);

  if (error) {
    return <div className="text-sm text-content-tertiary py-3 text-center">{t('ledger.list.loadFailed')}</div>;
  }
  if (loading && rows.length === 0) {
    return <div className="text-sm text-content-tertiary py-3 text-center">{t('ledger.list.loading')}</div>;
  }
  if (rows.length === 0) {
    return <div className="text-sm text-content-tertiary py-3 text-center">{t('ledger.list.noMisfiled')}</div>;
  }

  const runRepair = async () => {
    if (!target) return;
    setBusy(true);
    try {
      // ⚠️ 版数を必ず送る。省くと後端は照合をスキップするので、この一覧を開いたあとに
      //    VBA の再同期が金額や取引先を書き換えていた場合、確認ダイアログが古い値を
      //    見せたまま新しい記録を<b>取り消せない形で</b>訂正してしまう。
      //    食い違えば後端が 409 を返し、利用者は現物を見直してから押し直せる。
      const res = await slipApi.reclassifyAsSale(
        target.slipId, target.slipVersion ?? undefined, operatorName);
      // ⚠️ 買掛金の警告を成功トーストで塗り潰さない。支払済みの債務は取り消されずに残る
      if (res.data.payableWarning) {
        toast.warning(res.data.payableWarning);
      } else {
        toast.success(t('ledger.fix.misfiledDone', { no: target.slipNo }));
      }
      setTarget(null);
      onRepaired();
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
        const face = misfiledFace(row);
        const canAct = canRepairMisfiled(row, role);
        const blocked = misfiledBlockedReason(row, role);
        return (
          <div
            key={row.entryId}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 max-md:min-h-touch rounded-md border border-line"
          >
            <span className="system-caption text-xs font-mono text-content-tertiary shrink-0">No.{row.slipNo}</span>
            <span className="text-sm text-content truncate flex-1">{row.customerName || t('ledger.list.unknownPartner')}</span>
            <span className="system-caption text-xs text-content-tertiary shrink-0 hidden sm:inline">{row.entryDate}</span>
            <span className="system-number text-sm font-semibold text-content tabular-nums shrink-0">{formatYen(row.amount)}</span>
            <span
              className={`system-caption text-[10px] font-semibold rounded px-1.5 py-0.5 shrink-0 ${
                face.tone === 'error' ? 'accent-red-bg accent-red' : 'accent-amber-bg accent-amber'
              }`}
            >
              {t(face.label)}
            </span>
            <button
              type="button"
              disabled={!canAct}
              title={blocked ? t(blocked) : t('ledger.fix.misfiledHint')}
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
        title={t('ledger.fix.misfiledTitle')}
        message={target ? describeMisfiledRepair(target, t) : ''}
        variant="warning"
        confirmText={busy ? t('ledger.fix.processing') : t('ledger.fix.confirm')}
        cancelText={t('ledger.fix.cancel')}
        onConfirm={runRepair}
        onCancel={() => setTarget(null)}
      />
    </div>
  );
}
