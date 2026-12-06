import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { YardArrival } from '../../api/yardArrivals';
import { useI18n } from '../../i18n/useI18n';
import { clockOf, type CameraMark } from '../../utils/yardArrival';
import { YardPlateImage } from './YardPlateImage';

/**
 * 候補の脚の「カメラ HH:mm の読み」（裁定 256〔仮番〕・D 稿 ②）。押すと小図が浮く（body へ fixed・何も動かさない）。
 * 入れた後でも、カメラが実際に何を写したかを見返せる。
 */
export default function YardPlatePeek({ mark }: { mark: CameraMark }) {
  const { t } = useI18n();
  const btnRef = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);

  useEffect(() => {
    if (!at) return;
    const close = (e: Event) => { if (!btnRef.current?.contains(e.target as Node)) setAt(null); };
    document.addEventListener('pointerdown', close, true);
    document.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('pointerdown', close, true);
      document.removeEventListener('scroll', close, true);
    };
  }, [at]);

  const arrival: YardArrival = {
    id: mark.imageEventId ?? 0, plateNo: mark.plateKey, region: mark.region, classNo: mark.classNo, kana: mark.kana,
    full: mark.region !== '', seenAt: mark.seenAt, imageEventId: mark.imageEventId,
  };
  return (
    <>
      <button ref={btnRef} type="button" data-testid="yard-plate-peek"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          if (at) { setAt(null); return; }
          const r = btnRef.current?.getBoundingClientRect();
          if (r) setAt({ left: Math.max(8, Math.min(r.left, window.innerWidth - 216)), top: r.bottom + 4 });
        }}
        className="shrink-0 font-semibold text-[#0071e3] underline decoration-dotted underline-offset-2 dark:text-[#8eb6ff]">
        {t('ui.yard.peek', { time: clockOf(mark.seenAt) })}
      </button>
      {at && createPortal(
        <div data-testid="yard-plate-peek-pop" className="rounded-lg border border-line bg-surface-card p-2 shadow-lg"
          style={{ position: 'fixed', zIndex: 60, left: at.left, top: at.top, width: 208 }}>
          <div className="flex justify-center [&>*]:!h-24 [&>*]:!w-48"><YardPlateImage arrival={arrival} /></div>
          {mark.imageEventId == null && <div className="mt-1 text-center text-[10px] text-content-tertiary">{t('ui.yard.peekNoImage')}</div>}
        </div>,
        document.body,
      )}
    </>
  );
}
