import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { tempSlipApi } from '../../api/tempSlips';
import type { TempSlipView } from '../../api/tempSlips';
import { decodeBlobErrorBody, getApiErrorMessage } from '../../api/client';
import { useI18n } from '../../i18n/useI18n';
import { printPdfBlob } from '../../utils/printPdf';
import {
  canContinueFromTemp, convertedLineParts, formatNetWeight, formatTempDateTime, tempSlipStatusKind,
} from '../../utils/tempSlip';
import { forgetTempOpened, getTempOpenedAt } from '../../utils/tempSlipOpened';
import TempSlipContinueGuard from './TempSlipContinueGuard';
import TempSlipManualLinkDialog from './TempSlipManualLinkDialog';

const BADGE: Record<ReturnType<typeof tempSlipStatusKind>, string> = {
  // 未転記は琥珀（草稿どおり）。転記済みは<b>緑にしない</b>（緑は「記入済」専用）— 灰底・深い字（#e5e7eb / #1f2937・大王 2026-10-06）
  pending: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200',
  converted: 'bg-gray-200 text-gray-800 dark:bg-gray-700 dark:text-gray-100',
  void: 'bg-surface-alt text-content-tertiary border border-line',
};

/**
 * 仮一時記録（一時計量票）の一覧（大王 2026-10-05 草稿 v3.1「一時記録リスト」）。
 * 列は 仮No. / 日時 / 品目摘要 / 正味重量 / ステータス / 操作。<b>未転記だけ</b>「正式開単へ続ける →」が出る。
 * 再印刷は同じ紙（冻結内容）をもう一度出す（印刷回数が 1 つ増える）。
 *
 * <p>データは親が持つ（{@code useTempSlipRecords}）。ここは描くだけで、一覧の件数は親の見出しにも使う。</p>
 */
export default function TempSlipRecords({
  rows, loading, failed, onContinue, onClose, onChanged,
}: {
  rows: TempSlipView[];
  loading: boolean;
  failed: boolean;
  /** 「正式開単へ続ける」。詳細（冻結した行）を取ってから渡す。失敗は呼び出し側に伝わらず、ここで知らせる */
  onContinue: (view: TempSlipView) => void;
  onClose: () => void;
  /** 一覧が古かったと分かったとき（別の窓で転記・作廃された）。親が取り直す */
  onChanged?: () => void;
}) {
  const { t } = useI18n();
  const [busyId, setBusyId] = useState<number | null>(null);
  const [linkTarget, setLinkTarget] = useState<TempSlipView | null>(null);
  const [guardTarget, setGuardTarget] = useState<{ row: TempSlipView; openedAt: string } | null>(null);

  // この PC が開いた覚えは、転記済み・作廃になった記録の分は要らない（一覧に出た分だけ掃除する）
  useEffect(() => {
    forgetTempOpened(rows.filter(r => !canContinueFromTemp(r)).map(r => r.id));
  }, [rows]);
  const openedAtById = useMemo(() => {
    const m = new Map<number, string>();
    for (const r of rows) {
      if (!canContinueFromTemp(r)) continue;
      const at = getTempOpenedAt(r.id);
      if (at) m.set(r.id, at);
    }
    return m;
  }, [rows]);

  const requestContinue = (r: TempSlipView) => {
    const openedAt = openedAtById.get(r.id);
    if (openedAt) setGuardTarget({ row: r, openedAt });
    else void handleContinue(r);
  };

  const handleContinue = async (r: TempSlipView) => {
    if (busyId !== null) return;
    setBusyId(r.id);
    try {
      const detail = await tempSlipApi.get(r.id);
      // 🔴 開くかどうかは<b>いま後端が言っている状態</b>で決める。一覧は開いた時点の写しなので、
      // その後に別の窓で転記・作廃されていたら、ここで止める（止めないと同じ称重から正式伝票が 2 枚できる）
      if (!canContinueFromTemp(detail.data)) {
        toast.error(t('tempSlip.list.notContinuable'));
        onChanged?.();
        return;
      }
      onContinue(detail.data);
      onClose();
    } catch (e) {
      toast.error(getApiErrorMessage(e, t('tempSlip.list.openFailed')));
    } finally {
      setBusyId(null);
    }
  };

  const handleReprint = async (r: TempSlipView) => {
    if (busyId !== null) return;
    setBusyId(r.id);
    try {
      const pdf = await tempSlipApi.print(r.id);
      await printPdfBlob(pdf.data, `一時計量票_${String(r.tempNo).padStart(4, '0')}`);
    } catch (e) {
      await decodeBlobErrorBody(e);
      toast.error(getApiErrorMessage(e, t('tempSlip.list.reprintFailed')));
    } finally {
      setBusyId(null);
    }
  };

  if (loading && rows.length === 0) {
    return <div className="px-5 py-10 text-center text-sm text-content-tertiary">{t('tempSlip.list.loading')}</div>;
  }
  if (failed && rows.length === 0) {
    return <div role="alert" className="px-5 py-10 text-center text-sm text-red-600">{t('tempSlip.list.loadFailed')}</div>;
  }
  if (rows.length === 0) {
    return <div className="px-5 py-10 text-center text-sm text-content-secondary">{t('tempSlip.list.empty')}</div>;
  }

  return (
    <div className="overflow-x-auto" data-testid="temp-slip-records">
      <div className="md:min-w-[640px]">
        {/* 見出し行は PC だけ。手機は 1 件ずつ折り返して並べる（カード状） */}
        <div className="hidden md:grid md:grid-cols-[1.1fr_1fr_1.8fr_1fr_0.9fr_1.6fr] items-center px-4 py-2 bg-surface-alt border-b border-line text-xs font-semibold text-content-secondary">
          <div>{t('tempSlip.col.no')}</div>
          <div>{t('tempSlip.col.dateTime')}</div>
          <div>{t('tempSlip.col.summary')}</div>
          <div>{t('tempSlip.col.weight')}</div>
          <div>{t('tempSlip.col.status')}</div>
          <div />
        </div>
        {rows.map(r => {
          const kind = tempSlipStatusKind(r.status);
          const busy = busyId === r.id;
          const converted = convertedLineParts(r);
          const openedAt = openedAtById.get(r.id);
          return (
            <div
              key={r.id}
              data-testid="temp-slip-row"
              className="flex flex-wrap items-center gap-x-3 gap-y-1 md:grid md:grid-cols-[1.1fr_1fr_1.8fr_1fr_0.9fr_1.6fr] md:gap-0 px-4 py-3 border-b border-line text-sm text-content"
            >
              <div className="font-bold tabular-nums">{r.tempNoLabel}</div>
              <div className="tabular-nums">{formatTempDateTime(r.issuedAt)}</div>
              <div className="max-md:basis-full order-last md:order-none truncate pr-2" title={r.itemSummary}>{r.itemSummary}</div>
              <div className="tabular-nums">{formatNetWeight(r.totalWeight)}</div>
              <div>
                <span className={`inline-block text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${BADGE[kind]}`}>
                  {t(`tempSlip.status.${kind}` as 'tempSlip.status.pending')}
                </span>
              </div>
              <div className="max-md:basis-full order-last flex flex-wrap items-center justify-end gap-3 text-xs font-semibold md:order-none">
                {converted && (
                  <span data-no-jump="initial" data-testid="temp-slip-converted-line" className="font-normal text-content-secondary">
                    {converted.manual
                      ? t('tempSlip.converted.manual', { no: converted.slipNo, time: converted.at })
                      : t('tempSlip.converted.slipNo', { no: converted.slipNo })}
                  </span>
                )}
                <button
                  type="button"
                  data-testid="temp-slip-reprint"
                  onClick={() => { void handleReprint(r); }}
                  disabled={busyId !== null}
                  className="text-content-secondary hover:underline disabled:opacity-50 max-md:min-h-touch max-md:min-w-touch max-md:px-2"
                >
                  {t('tempSlip.action.reprint')}
                </button>
                {canContinueFromTemp(r) && (
                  <button
                    type="button"
                    data-testid="temp-slip-manual-link"
                    onClick={() => setLinkTarget(r)}
                    disabled={busyId !== null}
                    className="rounded-md border border-orange-400 px-2.5 py-1 text-orange-800 hover:bg-orange-50 dark:text-orange-300 dark:hover:bg-orange-900/20 disabled:opacity-50 max-md:min-h-touch max-md:min-w-touch max-md:px-3"
                  >
                    {t('tempSlip.action.manualLink')}
                  </button>
                )}
                {canContinueFromTemp(r) && (
                  <button
                    type="button"
                    data-testid="temp-slip-continue"
                    onClick={() => requestContinue(r)}
                    disabled={busyId !== null}
                    aria-busy={busy}
                    className="text-blue-600 hover:underline disabled:opacity-50 max-md:min-h-touch max-md:min-w-touch max-md:px-2"
                  >
                    {t('tempSlip.action.continue')}
                  </button>
                )}
              </div>
              {openedAt && (
                <div data-no-jump="initial"
                  data-testid="temp-slip-opened-hint"
                  className="order-last max-md:basis-full md:col-span-6 mt-1 rounded-md border border-dashed border-amber-500 bg-amber-50 dark:bg-amber-900/20 px-3 py-1.5 text-xs text-amber-900 dark:text-amber-200"
                >
                  {t('tempSlip.opened.hint', { time: formatTempDateTime(openedAt) })}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {guardTarget && (
        <TempSlipContinueGuard
          temp={guardTarget.row}
          openedAt={guardTarget.openedAt}
          onCancel={() => setGuardTarget(null)}
          onLink={() => { setLinkTarget(guardTarget.row); setGuardTarget(null); }}
          onOpen={() => { const r = guardTarget.row; setGuardTarget(null); void handleContinue(r); }}
        />
      )}
      {linkTarget && (
        <TempSlipManualLinkDialog
          temp={linkTarget}
          rows={rows}
          onClose={() => setLinkTarget(null)}
          onLinked={() => { onChanged?.(); }}
          onStale={() => { onChanged?.(); }}
        />
      )}
    </div>
  );
}
