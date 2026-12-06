import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import { invalidateCounterIdThumbCache, useCounterIdThumb } from '../../hooks/useCounterIdThumb';
import type { CounterIdThumb } from '../../utils/counterStrip';
import Modal from '../ui/Modal';
import IntakeOcrReadPanel from './IntakeOcrReadPanel';

/**
 * 顧客名の格の右端の証件（表）の小図（大王 2026-09-27 草稿 push-details ④・受付条から移した #313 の形）。
 * 高さは名前の入力欄に揃え、行を増やさない。押すと拡大（読むだけ・「閲覧は記録されます」・保存や編集の入口は無い）。
 * 🔴 画像（data URL）は img に入れるだけ —— store・localStorage へは置かない（証件の画像）。
 */
export default function CustomerIdThumb({ thumb, sessionId, onUseName }: { thumb: CounterIdThumb | null; sessionId?: string | null; onUseName?: (name: string) => void }) {
  const { t } = useI18n();
  const intakeId = thumb?.kind === 'IMAGE' ? thumb.intakeId : null;
  const [imageRefresh, setImageRefresh] = useState(0);
  const [imageFailed, setImageFailed] = useState(false);
  const imageLoadFailed = useCallback(() => setImageFailed(true), []);
  const url = useCounterIdThumb(intakeId, imageRefresh, imageLoadFailed);
  const [openFor, setOpenFor] = useState<string | null>(null);
  const sourceKey = thumb?.kind === 'IMAGE' ? `${sessionId ?? ''}:${thumb.intakeId}` : null;
  const currentSource = useRef(sourceKey);
  const automaticRefreshes = useRef(0);
  useLayoutEffect(() => { currentSource.current = sourceKey; }, [sourceKey]);
  // 新しい写しの釦が触れる前に旧状態を消す。passive effect では最初のクリックを後から閉じてしまう。
  useLayoutEffect(() => { setOpenFor(null); setImageFailed(false); automaticRefreshes.current = 0; }, [sourceKey]);
  const refreshImage = useCallback((manual = false) => {
    if (currentSource.current !== sourceKey || intakeId == null) return;
    if (manual) automaticRefreshes.current = 0;
    else if (++automaticRefreshes.current > 2) { setImageFailed(true); return; }
    invalidateCounterIdThumbCache(intakeId);
    setImageFailed(false);
    setImageRefresh(value => value + 1);
  }, [sourceKey, intakeId]);
  const sourceChanged = useCallback(() => refreshImage(), [refreshImage]);
  if (!thumb) return null;
  if (thumb.kind === 'NONE') {
    return (
      <span className="shrink-0 whitespace-nowrap rounded border border-line px-1.5 py-0.5 text-xs text-content-secondary"
        data-testid="customer-id-none">
        {t('counterStrip.idThumb.none')}
      </span>
    );
  }
  if (!url && openFor !== sourceKey && !imageFailed) return null;
  return (
    <>
      {imageFailed ? <button type="button" data-testid="customer-id-thumb" onClick={() => { setOpenFor(sourceKey); refreshImage(true); }}
        title={t('counterStrip.idThumb.title')} className="pointer-events-auto shrink-0 rounded border border-line px-2 py-1">{t('intakeOcr.retry')}</button> : url && <button type="button" onClick={() => { automaticRefreshes.current = 0; setOpenFor(sourceKey); }} title={t('counterStrip.idThumb.enlarge')}
        className="pointer-events-auto shrink-0 rounded border border-line bg-white p-0" data-testid="customer-id-thumb">
        <img src={url} alt={t('counterStrip.idThumb.alt')} className="block h-9 w-auto rounded" />
      </button>}
      {openFor !== null && openFor === sourceKey && (
        <Modal title={t('counterStrip.idThumb.title')} ariaLabel={t('counterStrip.idThumb.title')}
          onClose={() => setOpenFor(null)} maxWidth="max-w-2xl">
          <div className="p-4">
            {url && !imageFailed ? <>
              <img src={url} alt={t('counterStrip.idThumb.alt')} className="w-full rounded border border-line bg-white"
                data-testid="customer-id-large" />
              <IntakeOcrReadPanel key={`${sourceKey}:${url}`} intakeId={thumb.intakeId} sessionId={sessionId} imageUrl={url} onSourceChanged={sourceChanged} onUseName={onUseName ? name => { onUseName(name); setOpenFor(null); } : undefined} />
            </> : <div role={imageFailed ? 'alert' : 'status'} data-testid={imageFailed ? 'intake-image-error' : 'intake-image-refreshing'}>
              <p>{t(imageFailed ? 'intakeOcr.imageFailed' : 'intakeOcr.imageRefreshing')}</p>
              {imageFailed && <button type="button" data-testid="intake-image-retry" onClick={() => refreshImage(true)} className="mt-2 rounded border border-line px-3 py-2">{t('intakeOcr.retry')}</button>}
            </div>}
            <p className="mt-2 text-sm text-content-secondary">{t('counterStrip.idThumb.audit')}</p>
          </div>
        </Modal>
      )}
    </>
  );
}
