import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { slipPrintSnapshotsApi } from '../../api/slipPrintSnapshots';
import { useBackClosesLayer } from '../../hooks/useBackClosesLayer';
import { useI18n } from '../../i18n/useI18n';
import { downloadBlob } from '../../utils/downloadBlob';
import { createEpochGuard } from '../../utils/epochGuard';
import { historyPdfFilename } from '../../utils/historyPdfSource';
import { historyPrintVersionError, historyPrintVersions, isSelectedFrozenPdf, type HistoryPrintVersion } from '../../utils/historyPrintVersions';
import { isTopLayer } from '../../utils/layerStack';
import Button from '../ui/Button';
import LoadGate from '../ui/LoadGate';
import Modal from '../ui/Modal';
import ReservedSlot from '../ui/ReservedSlot';
import Skeleton from '../ui/Skeleton';

/** Keep mounted with slipId=null when closed, so the router layer can be reclaimed. */
export default function HistoryPrintVersionsModal({ slipId, onClose }: {
  slipId: number | null;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const epoch = useRef(createEpochGuard());
  const listAbort = useRef<AbortController | null>(null);
  const pdfAbort = useRef<AbortController | null>(null);
  const activeSlip = useRef(slipId);
  const busyRef = useRef(false);
  const [rows, setRows] = useState<HistoryPrintVersion[]>([]);
  const [rowsSlip, setRowsSlip] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyVersion, setBusyVersion] = useState<number | null>(null);
  const [error, setError] = useState<ReturnType<typeof historyPrintVersionError> | 'mismatch' | null>(null);
  const [downloadStarted, setDownloadStarted] = useState<number | null>(null);
  // 閉じても mount したままなので、開き直した最初の描画に前回の結果が残る。描画中に捨てて骨架から始める
  const [openedFor, setOpenedFor] = useState(slipId);
  if (openedFor !== slipId) {
    setOpenedFor(slipId);
    setRows([]);
    setRowsSlip(null);
    setError(null);
  }

  const invalidate = useCallback(() => {
    epoch.current.next();
    listAbort.current?.abort();
    pdfAbort.current?.abort();
    busyRef.current = false;
  }, []);

  // Invalidate in the commit itself, before a response can update the newly selected slip.
  useLayoutEffect(() => {
    activeSlip.current = slipId;
    invalidate();
    return invalidate;
  }, [slipId, invalidate]);

  const close = useCallback(() => {
    if (!isTopLayer('history:printVersions')) return;
    invalidate();
    onClose();
  }, [invalidate, onClose]);
  useBackClosesLayer({ isOpen: slipId !== null, onClose: close, token: 'history:printVersions' });

  const load = useCallback(async () => {
    invalidate();
    setRows([]);
    setRowsSlip(null);
    setError(null);
    setDownloadStarted(null);
    setBusyVersion(null);
    if (slipId === null) { setLoading(false); return; }
    const captured = epoch.current.current();
    const controller = new AbortController();
    listAbort.current = controller;
    setLoading(true);
    try {
      const response = await slipPrintSnapshotsApi.list(slipId, controller.signal);
      if (!epoch.current.isCurrent(captured)) return;
      setRows(historyPrintVersions(response.data));
      setRowsSlip(slipId);
    } catch (err) {
      if (epoch.current.isCurrent(captured)) setError(historyPrintVersionError(err));
    } finally {
      if (epoch.current.isCurrent(captured)) setLoading(false);
    }
  }, [invalidate, slipId]);
  useEffect(() => { void load(); }, [load]);

  const download = async (row: HistoryPrintVersion) => {
    if (slipId === null || rowsSlip !== slipId || activeSlip.current !== slipId || !row.complete || row.version === null || busyRef.current) return;
    busyRef.current = true;
    const version = row.version;
    const captured = epoch.current.current();
    const controller = new AbortController();
    pdfAbort.current = controller;
    setBusyVersion(version);
    setError(null);
    setDownloadStarted(null);
    try {
      const response = await slipPrintSnapshotsApi.download(slipId, version, controller.signal);
      if (!epoch.current.isCurrent(captured)) return;
      if (!isSelectedFrozenPdf(response.headers, version, response.data)) {
        setError('mismatch');
        return;
      }
      const name = historyPdfFilename(response.headers, `saved-print-v${version}.pdf`);
      downloadBlob(response.data, 'application/pdf', name);
      setDownloadStarted(version);
    } catch (err) {
      if (epoch.current.isCurrent(captured)) setError(historyPrintVersionError(err));
    } finally {
      if (epoch.current.isCurrent(captured)) {
        busyRef.current = false;
        setBusyVersion(null);
      }
    }
  };

  if (slipId === null) return null;
  return <Modal title={t('history.printVersions.title')} onClose={close} mobileFull maxWidth="max-w-2xl">
    <div className="space-y-4 p-4 text-content">
      <p className="text-sm text-content-secondary">{t('history.printVersions.notice')}</p>
      {/* 🔴 最高指示 111 ④: 一覧の要求が返るまで同じ形の骨架を出して一度で画く（失敗も返ったに数える） */}
      <LoadGate settled={!loading && (rowsSlip === slipId || error !== null)} resetKey={slipId} testId="history-print-versions-skeleton" skeleton={(
        <div className="space-y-4">
          <p role="status" className="sr-only">{t('history.printVersions.loading')}</p>
          <div className="h-6" />
          {[0, 1].map((i) => <Skeleton key={i} className="h-24 w-full rounded-lg" />)}
        </div>
      )}>
      {loading && <p role="status">{t('history.printVersions.loading')}</p>}
      {/* 操作なしに出るのは骨架の後の一度目の描画だけ。後は自分で押した「再試行」「ダウンロード」の結果 */}
      {error && <div role="alert" data-no-jump="initial" className="space-y-2 rounded-lg border border-line p-3">
        <p>{t(`history.printVersions.${error}`)}</p>
        <Button variant="secondary" onClick={() => { void load(); }}>{t('history.printVersions.retry')}</Button>
      </div>}
      <ReservedSlot heightClass="h-6">{downloadStarted !== null && <p data-no-jump="reserved" role="status">{t('history.printVersions.started', { version: downloadStarted })}</p>}</ReservedSlot>
      {!loading && !error && rowsSlip === slipId && rows.length === 0 && <p>{t('history.printVersions.empty')}</p>}
      {!loading && rowsSlip === slipId && rows.length > 0 && <ul className="space-y-3" aria-label={t('history.printVersions.list')}>
        {rows.map((row, index) => <li key={`${row.version ?? 'unknown'}-${index}`} className="rounded-lg border border-line p-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <p className="font-semibold">{row.version !== null ? t('history.printVersions.version', { version: row.version }) : t('history.printVersions.unknownVersion')}</p>
              <p className="text-sm text-content-secondary">{t('history.printVersions.savedAt', { time: row.savedAt ?? t('history.printVersions.unknownTime') })}</p>
              <p className="text-sm">{t(row.complete ? 'history.printVersions.complete' : 'history.printVersions.incomplete')}</p>
            </div>
            <Button variant="secondary" disabled={!row.complete || busyVersion !== null} onClick={() => { void download(row); }}>
              {busyVersion === row.version && row.version !== null ? t('history.printVersions.downloading')
                : row.version !== null ? t('history.printVersions.download', { version: row.version }) : t('history.printVersions.cannotDownload')}
            </Button>
          </div>
          {!row.complete && <p className="mt-2 text-sm text-content-secondary">{t('history.printVersions.incompleteHint')}</p>}
        </li>)}
      </ul>}
      </LoadGate>
      <div className="flex justify-end"><Button variant="secondary" onClick={close}>{t('history.printVersions.close')}</Button></div>
    </div>
  </Modal>;
}
