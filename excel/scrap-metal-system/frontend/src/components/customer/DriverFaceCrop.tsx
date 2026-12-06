import { useState } from 'react';
import type { CustomerContact } from '../../types';
import { useI18n } from '../../i18n/useI18n';
import { useDriverFaceThumb } from '../../hooks/useDriverFaceThumb';
import { faceCrop, faceCropStyle, initialOf } from '../../utils/driverFaceWall';

/**
 * 司機の顔（証件の小図から顔の所を正方形で切る・大王 2026-11-24「看脸选人」）。
 * 切れない写し（パスポート・比の合わない写し）は全体を出して右上に「全体」。写しが無い人は姓の 1 字。
 * 大きさ・角の丸みは呼ぶ側の class（札 120px・開単の行 42px・名簿 40px）。押す働きは持たない（札の釦が持つ）。
 * 切り方の判断は `utils/driverFaceWall.ts` の faceCrop。
 */
export default function DriverFaceCrop({ customerId, contact, className, showWholeMark = true, testId }: {
  customerId: number;
  contact: CustomerContact;
  className: string;
  /** 小さい所（開単の行）では「全体」の札を出さない */
  showWholeMark?: boolean;
  testId?: string;
}) {
  const { t } = useI18n();
  const image = useDriverFaceThumb(customerId, contact);
  const [size, setSize] = useState<{ src: string; w: number; h: number } | null>(null);
  const [broken, setBroken] = useState<string | null>(null);
  if (!image || broken === image) {
    return <span aria-hidden="true" data-testid={testId ? `${testId}-none` : undefined}
      className={`${className} flex shrink-0 items-center justify-center border border-dashed border-line bg-surface-alt font-bold text-content-tertiary`}>
      {initialOf(contact.name)}
    </span>;
  }
  const known = size?.src === image ? size : null;
  const crop = known ? faceCrop(known.w, known.h) : null;
  const style = crop ? faceCropStyle(crop) : null;
  return <span aria-hidden="true" data-testid={testId} data-crop={crop?.kind ?? 'pending'}
    className={`${className} relative block shrink-0 overflow-hidden bg-surface-alt`}>
    {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- 読み込み完了・失敗は利用者の操作ではない（大きさを測るだけ） */}
    <img src={image} alt="" draggable={false}
      onLoad={e => setSize({ src: image, w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
      onError={() => setBroken(image)}
      className={style ? 'absolute max-w-none' : 'h-full w-full object-contain'}
      style={style ?? undefined} />
    {crop?.kind === 'whole' && showWholeMark && <span className="absolute right-1 top-1 rounded bg-black/55 px-1 text-[10px] font-semibold leading-4 text-white">
      {t('driverWall.whole')}</span>}
  </span>;
}
