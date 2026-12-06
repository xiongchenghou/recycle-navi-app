import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import type { CustomerContact } from '../../types';
import { useI18n } from '../../i18n/useI18n';
import { useDriverFaceThumb } from '../../hooks/useDriverFaceThumb';
import Modal from '../ui/Modal';

/**
 * 司機の証件を拡大して顔を見比べる（大王 2026-10-11・草稿 ③）。← → で同じ会社の他の司機へ切り替え、
 * 「この方で受付」で本次司機に決めて署名へ送る（{@code onPick} が無い所では見るだけ）。
 * 写しの無い司機も並びには入る（名前と「写しなし」）—— 飛ばすと人数が合わなくなる。
 */
export default function DriverFaceZoom({ customerId, companyName, drivers, index, onIndex, onClose, onPick, pickLabelKey }: {
  customerId: number;
  companyName: string;
  drivers: CustomerContact[];
  index: number;
  onIndex: (index: number) => void;
  onClose: () => void;
  onPick?: (contact: CustomerContact) => void;
  pickLabelKey?: 'driverFace.pick' | 'driverFace.view';
}) {
  const { t } = useI18n();
  const current = drivers[Math.min(Math.max(index, 0), drivers.length - 1)];
  const subject = current ?? { id: -1, counterEvidence: null };
  const thumb = useDriverFaceThumb(customerId, subject);
  const image = useDriverFaceThumb(customerId, subject, 'full') ?? thumb;
  const total = drivers.length;
  const go = (step: number) => { if (total > 1) onIndex((index + step + total) % total); };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); }
      if (e.key === 'ArrowRight') { e.preventDefault(); go(1); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  if (!current) return null;
  const last = current.confirmedAt ?? current.updatedAt;
  return createPortal(<Modal title={t('driverFace.zoomTitle', { company: companyName, n: index + 1, total })} onClose={onClose} maxWidth="max-w-3xl">
    <div className="flex items-center gap-3 p-4" data-testid="driver-face-zoom">
      <button type="button" aria-label={t('driverFace.prev')} disabled={total < 2} onClick={() => go(-1)} data-testid="driver-face-prev"
        className="h-11 w-11 shrink-0 rounded-full border border-line bg-surface-card text-xl text-content disabled:opacity-40">‹</button>
      <div className="flex min-w-0 flex-1 flex-wrap items-stretch gap-4">
        <div className="flex aspect-[1.58] w-full max-w-[28rem] items-center justify-center overflow-hidden rounded-lg border border-line bg-surface-alt">
          {image ? <img src={image} alt={t('driverFace.imageAlt', { name: current.name })} draggable={false} className="h-full w-full object-contain" />
            : <span className="text-sm text-content-tertiary">{t('driverFace.noCopy')}</span>}
        </div>
        <div className="flex min-w-[12rem] flex-1 flex-col gap-2">
          <b className="text-2xl text-content" data-testid="driver-face-name">{current.name}</b>
          {current.furigana && <span className="text-sm text-content-tertiary">{current.furigana}</span>}
          {last && <span className="text-sm text-content-secondary">{t('driverFace.lastVisit', { date: last.slice(0, 10) })}</span>}
          <span className="flex-1" />
          {onPick && <button type="button" data-testid="driver-face-pick" onClick={() => onPick(current)}
            className="min-h-12 rounded-lg bg-blue-600 px-4 text-base font-bold text-white">{t(pickLabelKey ?? 'driverFace.pick')}</button>}
          <button type="button" onClick={onClose} data-testid="driver-face-back"
            className="min-h-10 rounded-lg border border-line bg-surface-card px-4 text-sm font-semibold text-content">{t('driverFace.back')}</button>
        </div>
      </div>
      <button type="button" aria-label={t('driverFace.next')} disabled={total < 2} onClick={() => go(1)} data-testid="driver-face-next"
        className="h-11 w-11 shrink-0 rounded-full border border-line bg-surface-card text-xl text-content disabled:opacity-40">›</button>
    </div>
  </Modal>, document.body);
}
