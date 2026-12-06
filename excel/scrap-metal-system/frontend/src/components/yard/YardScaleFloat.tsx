import { useEffect, useRef, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { YardArrival } from '../../api/yardArrivals';
import type { TabScaleState } from '../../hooks/useYardPrefill';
import { useI18n } from '../../i18n/useI18n';
import { SCALE_CHIP_MS } from '../../utils/yardScale';
import { YardPlateImage, useYardReading } from './YardPlateImage';
import { keepFocus, useFloatBelow } from './useFloatBelow';

/**
 * F8／F9 の後に車号の欄の下へ浮かせる 2 つ（D 稿 KiDWLsH5 情形 6〜15）。どちらも body へ fixed で何も押し下げない（裁定 111）。
 * - {@link YardScaleChip}: カメラで直接書いた後の札。5 秒か次の操作で畳む（大王 Q4）。畳んだ後は角標「カメラ」を押せば開く
 * - {@link YardScaleHint}: 黄の注意。止めない・変えない。✕ か車号が替われば消える
 */
const CHIP_W = 320;
const HINT_W = 360;

export function YardScaleChip({ anchorRef, cam, onUndo, onClose }: {
  anchorRef: RefObject<HTMLElement | null>;
  cam: NonNullable<TabScaleState['cam']>;
  onUndo: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const reading = useYardReading();
  const pos = useFloatBelow(anchorRef, CHIP_W);
  const boxRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });
  useEffect(() => {
    const timer = setTimeout(() => closeRef.current(), SCALE_CHIP_MS);
    // 次の操作（札の外を押す・何かキーを打つ）で畳む。札の中の釦は効かせる
    const outside = (e: Event) => { if (!boxRef.current?.contains(e.target as Node)) closeRef.current(); };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', outside, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', outside, true);
    };
  }, []);

  return createPortal(
    <div ref={boxRef} data-testid="yard-scale-chip" role="status"
      className="entry-workspace rounded-xl border border-line bg-surface-card p-2.5 shadow-lg"
      style={{ position: 'fixed', zIndex: 41, width: CHIP_W, left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? 'visible' : 'hidden' }}>
      <div className="flex items-center gap-2.5">
        <YardPlateImage arrival={cam.arrival} small />
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-bold text-content">
            {t(cam.field === 'tare' ? 'ui.yard.scale.wroteTare' : 'ui.yard.scale.wroteGross')}
          </div>
          <div className="truncate text-[11px] text-content-secondary">{reading(cam.arrival)}</div>
        </div>
      </div>
      <div className="mt-1 space-y-0.5 text-[11px] text-content-tertiary">
        {cam.from && <div className="truncate" data-testid="yard-scale-chip-from">{t('ui.yard.scale.replaced', { no: cam.from })}</div>}
        <div className="truncate">{t('ui.yard.scale.noCustomer')}</div>
      </div>
      <div className="mt-2 flex items-center justify-end gap-2">
        <button type="button" onMouseDown={keepFocus} onClick={onUndo} data-testid="yard-scale-undo"
          className="inline-flex h-8 items-center rounded-lg border border-line px-2.5 text-xs text-content-secondary hover:bg-surface-hover">
          {t('ui.yard.scale.undo')}
        </button>
        <button type="button" onMouseDown={keepFocus} onClick={onClose} data-testid="yard-scale-chip-close"
          className="inline-flex h-8 items-center rounded-lg bg-[#0071e3] px-3 text-xs font-bold text-white hover:bg-[#0062c4]">
          {t('ui.yard.scale.close')}
        </button>
      </div>
    </div>,
    document.body,
  );
}

export function YardScaleHint({ anchorRef, hint, plateNo, weighed, onClose }: {
  anchorRef: RefObject<HTMLElement | null>;
  hint: NonNullable<TabScaleState['hint']>;
  plateNo: string;
  weighed: Partial<Record<'gross' | 'tare', YardArrival>> | undefined;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const reading = useYardReading();
  const pos = useFloatBelow(anchorRef, HINT_W);
  const r = reading(hint.arrival);
  const [title, body] = hint.kind === 'mismatch'
    ? [t('ui.yard.scale.mismatchTitle', { reading: r }), t('ui.yard.scale.mismatchBody', { no: plateNo })]
    : hint.kind === 'otherTab'
      ? [t('ui.yard.scale.otherTabTitle', { no: r }), t('ui.yard.scale.otherTabBody')]
      : hint.kind === 'tareDiff'
        ? [t('ui.yard.scale.tareDiffTitle'), t('ui.yard.scale.tareDiffBody', {
          a: weighed?.gross ? reading(weighed.gross) : '—', b: weighed?.tare ? reading(weighed.tare) : '—' })]
        : [t('ui.yard.scale.scaleCarTitle', { reading: r }), t('ui.yard.scale.scaleCarBody')];
  return createPortal(
    <div data-testid="yard-scale-hint" data-kind={hint.kind} role="status"
      className="entry-workspace flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-2.5 text-amber-900 shadow-lg dark:border-amber-500/50 dark:bg-amber-950 dark:text-amber-100"
      style={{ position: 'fixed', zIndex: 41, width: HINT_W, left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? 'visible' : 'hidden' }}>
      <div className="min-w-0 flex-1">
        <div className="text-xs font-bold leading-snug">{title}</div>
        <div className="mt-0.5 text-[11px] leading-snug">{body}</div>
      </div>
      <button type="button" onMouseDown={keepFocus} onClick={onClose} data-testid="yard-scale-hint-close"
        title={t('ui.yard.scale.close')} aria-label={t('ui.yard.scale.close')}
        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-amber-800 hover:bg-amber-100 dark:text-amber-200 dark:hover:bg-amber-900">
        ✕
      </button>
    </div>,
    document.body,
  );
}
