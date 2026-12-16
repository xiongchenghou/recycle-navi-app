import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { honninKakuninApi } from '../../api/honninKakunin';
import { bulkErrorMessage } from '../../api/honninBulk';
import { useBackClosesLayer } from '../../hooks/useBackClosesLayer';
import { useI18n } from '../../i18n/useI18n';
import { downloadBlob } from '../../utils/downloadBlob';
import { downloadProgressLabel } from '../../utils/downloadProgress';
import { printPdfBlob } from '../../utils/printPdf';
import { isSelectable, rowTime, type SearchRow } from '../../utils/honninSearch';
import Modal from '../ui/Modal';

type Paper = { slipId: number } & ({ state: 'loading'; progress: string } | { state: 'ready'; blob: Blob; url: string } | { state: 'failed'; reason: string });

/**
 * 本人確認書を画面の中で見る（大王 2026-12-17・草稿 YT1VQy1aPB11ETV31sKNZc）。新しい窓は開かない。
 * 左に紙・右に伝票の要点と 印刷／ダウンロード／前後の 1 枚。
 *
 * <p>🔴 紙は必ず<b>今の伝票の物</b>だけを出す: 受け取った紙は伝票の id と組で持ち、id が今の行と違えば出さない
 * （次へを続けて押して、前の人の紙が後から届いても混ざらない）。</p>
 *
 * @param rows 今の一覧（前へ・次へはこの並びの出せる行だけを渡る）
 */
export default function HonninPaperViewer({ row, rows, onMove, onClose }: {
  row: SearchRow & { slipId: number };
  rows: readonly SearchRow[];
  onMove: (r: SearchRow & { slipId: number }) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const { slipId, slipNo } = row;
  const [paper, setPaper] = useState<Paper | null>(null);
  const [retry, setRetry] = useState(0);
  const [printing, setPrinting] = useState(false);
  /** この弾窗を開いている間に受け取った紙。前へ戻ったときにもう一度待たせない */
  const kept = useRef(new Map<number, Blob>());
  useBackClosesLayer({ isOpen: true, onClose, token: 'legalLedger:honninPaper' });

  useEffect(() => {
    let current = true;
    let url: string | null = null;
    const show = (blob: Blob) => {
      url = URL.createObjectURL(blob);
      setPaper({ slipId, state: 'ready', blob, url });
    };
    const load = async () => {
      const had = kept.current.get(slipId);
      if (had) { show(had); return; }
      setPaper({ slipId, state: 'loading', progress: '' });
      try {
        const res = await honninKakuninApi.pdf(slipId,
          e => { if (current) setPaper({ slipId, state: 'loading', progress: downloadProgressLabel(e) }); });
        if (!current) return;
        const blob = new Blob([res.data], { type: 'application/pdf' });
        kept.current.set(slipId, blob);
        show(blob);
      } catch (err) {
        const reason = await bulkErrorMessage(err, t('honninSearch.status.failedFallback'));
        if (current) setPaper({ slipId, state: 'failed', reason });
      }
    };
    void load();
    return () => {
      current = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [slipId, retry, t]);

  const now = paper?.slipId === slipId ? paper : null;
  const ready = now?.state === 'ready' ? now : null;
  const order = rows.filter(isSelectable);
  const at = order.findIndex(r => r.slipId === slipId);
  const move = (step: number) => { const next = order[at + step]; if (next) onMove(next); };

  const print = async () => {
    if (!ready || printing) return;
    setPrinting(true);
    try {
      await printPdfBlob(ready.blob, `本人確認書_${slipNo}`);
    } catch (err) {
      toast.error(t('honninSearch.viewFailed', { no: String(slipNo), reason: await bulkErrorMessage(err, t('honninSearch.status.failedFallback')) }));
    } finally {
      setPrinting(false);
    }
  };

  const title = t('honninSearch.viewTitle', { no: String(slipNo) });
  const main = 'system-action w-full rounded-xl bg-blue-600 px-4 text-base font-bold text-white hover:bg-blue-700 disabled:opacity-40';
  const sub = 'system-action inline-flex w-full items-center justify-center rounded-xl border border-line-strong bg-surface-card px-3 text-center text-sm font-semibold text-content hover:bg-surface-hover disabled:opacity-40';

  return (
    <Modal title={title} ariaLabel={title} maxWidth="max-w-[1180px]" mobileFull onClose={onClose}>
      <div className="hs-see gap-4 p-4 max-md:gap-2 max-md:p-2" data-testid="honnin-paper">
        <div className="min-h-0 min-w-0 overflow-hidden rounded-lg border border-line bg-surface-alt" aria-live="polite">
          {ready ? (
            <iframe title={title} src={`${ready.url}#navpanes=0&view=FitH`} data-testid="honnin-paper-frame" className="h-full w-full border-0 bg-white" />
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center text-base text-content">
              {now?.state === 'failed' ? (
                <>
                  <p data-testid="honnin-paper-failed" className="font-semibold text-red-600 dark:text-red-400">
                    {t('honninSearch.viewFailed', { no: String(slipNo), reason: now.reason })}
                  </p>
                  <button type="button" onClick={() => setRetry(n => n + 1)}
                    className="system-action min-h-12 rounded-xl border border-line-strong bg-surface-card px-5 text-base font-semibold text-content hover:bg-surface-hover">
                    {t('honninSearch.viewRetry')}
                  </button>
                </>
              ) : (
                <p>
                  {now?.state === 'loading' && now.progress ? t('honninSearch.viewReceiving', { no: String(slipNo), progress: now.progress })
                    : t('honninSearch.viewMaking', { no: String(slipNo) })}
                </p>
              )}
            </div>
          )}
        </div>
        <div className="hs-side">
          <div className="hs-full text-sm leading-6 text-content-secondary">
            <p className="break-words text-lg font-bold leading-snug text-content" data-testid="honnin-paper-name">{row.name || t('honninSearch.person.noName')}</p>
            {row.visitor && <p data-no-jump="initial">{t('honninSearch.cell.visitor', { name: row.visitor })}</p>}
            <p className="tabular-nums">{rowTime(row)} <b className="ml-2 text-content">¥{row.amount.toLocaleString('en-US')}</b></p>
          </div>
          <button type="button" data-testid="honnin-paper-print" className={main} disabled={!ready || printing} onClick={() => void print()}>
            {t('honninSearch.viewPrint')}
          </button>
          <button type="button" data-testid="honnin-paper-download" className={sub} disabled={!ready}
            onClick={() => { if (ready) downloadBlob(ready.blob, 'application/pdf', `本人確認書_${slipNo}.pdf`); }}>
            {t('honninSearch.viewDownload')}
          </button>
          <div className="hs-pn hs-full">
            <button type="button" data-testid="honnin-paper-prev" className={sub} disabled={at <= 0} onClick={() => move(-1)}>{t('honninSearch.viewPrev')}</button>
            <button type="button" data-testid="honnin-paper-next" className={sub} disabled={at < 0 || at >= order.length - 1} onClick={() => move(1)}>{t('honninSearch.viewNext')}</button>
          </div>
          {/* 手機の瀏覧器は枠の中に PDF の 1 頁目しか出さないことがあるので、大きく開く出口を置く */}
          <a href={ready?.url} target="_blank" rel="noreferrer" aria-disabled={!ready}
            className={`${sub} ${ready ? '' : 'pointer-events-none opacity-40'}`}>{t('honninSearch.viewNewWindow')}</a>
          <button type="button" className={`${sub} md:mt-auto`} onClick={onClose}>{t('honninSearch.viewClose')}</button>
        </div>
      </div>
    </Modal>
  );
}
